// Logique pure (aucun accès réseau ni page) : tarifs, charge, optimisation. Testée par test.js.

const PAS = 0.5;              // finesse du niveau de batterie, en %
const NIV = 100 / PAS;

// --- Tarifs publiés en texte libre -> €/kWh TTC, ou null si illisible ---
function lireTarif(txt) {
  if (!txt) return null;
  const prix = [];
  const json = /"energyPrice"\s*:\s*([\d.]+)/g;
  const libre = /(\d+(?:[.,]\d+)?)\s*(€|euros?|eur|e|cts?|centimes?|c€)\s*(ht|ttc)?\s*(?:\/|par|du|le)\s*kwh/gi;
  let m;
  while ((m = json.exec(txt))) prix.push(+m[1]);
  while ((m = libre.exec(txt))) {
    let p = parseFloat(m[1].replace(',', '.'));
    if (/^c/i.test(m[2])) p /= 100;
    if (/ht/i.test(m[3] || '')) p *= 1.2;
    prix.push(p);
  }
  const ok = prix.filter(p => p >= 0.1 && p <= 1.5);
  return ok.length ? Math.max(...ok) : null; // plusieurs tarifs (heures pleines/creuses) : le plus cher, par prudence
}

// --- Charge ---
// MG4 EV restylée 2026, 64 kWh LFP, 190 ch. Utile, pointe DC et WLTP (17,6) : fiches L'argus et ADAC.
// conso : estimation à 130 km/h (aucune mesure publiée pour cette version, l'ancienne 64 kWh est donnée à 24,0).
const MG4 = { batterie: 61.7, pmax: 154, conso: 23 };
// Batterie utile (kWh), pointe DC (kW), consommation à 130 km/h (kWh/100 km). Autres que la MG4 2026 : fiches EV Database lues le 29/12/2026,
// conso « Highway, Mild » multipliée par 23/18,7, rapport entre notre estimation et leur chiffre pour la MG4. Estimation, corrigeable dans les réglages.
const VOITURES = { 'MG4 64 kWh': [MG4.batterie, MG4.pmax, MG4.conso], 'Citroën ë-C3 44 kWh': [43.8, 97, 23.4], 'Dacia Spring 65': [25, 34, 21.2], 'Fiat 500e 42 kWh': [37.3, 85, 21.3], 'Hyundai Ioniq 5 84 kWh': [80, 263, 23.7], 'Hyundai Kona 65 kWh': [65.4, 105, 22.6], 'Kia EV3 Long Range': [78, 135, 22.9],
  'Kia EV6 Long Range': [80, 263, 23.7], 'Peugeot e-208 50 kWh': [46.3, 101, 21], 'Peugeot e-2008 54 kWh': [50.8, 107, 22.8], 'Renault 5 40 kWh': [40, 80, 20.9], 'Renault 5 52 kWh': [52, 101, 20.9], 'Renault Megane 60 kWh': [60, 129, 20.5], 'Renault Scenic 87 kWh': [87, 150, 24.4], 'Skoda Elroq 85': [77, 165, 22.9],
  'Skoda Enyaq 85': [77, 165, 22.3], 'Tesla Model 3': [60, 175, 16.6], 'Tesla Model Y': [60, 175, 20.8], 'Tesla Model Y Long Range': [75, 250, 20.9], 'Volkswagen ID.3 Pro': [59, 165, 21.4], 'Volkswagen ID.4 Pro': [77, 175, 23.1] };
// ponytail: forme de courbe supposée, calée sur le seul chiffre publié (10-80 % en 25 min) ; à remplacer par une courbe mesurée
function puissance(soc, voiture, pBorne) {
  const f = soc < 30 ? 1 : soc < 80 ? 1 - (soc - 30) / 50 * 0.68 : 0.32 - (soc - 80) / 20 * 0.24;
  return Math.min(pBorne, voiture.pmax * f);
}
const minutesPas = (soc, v, pBorne) => v.batterie * PAS / 100 / puissance(soc, v, pBorne) * 60;

// ponytail: conso constante, sans relief ni météo ; l'utilisateur augmente la conso en hiver
const pctPour = (km, v) => km * v.conso / v.batterie; // kWh/100km / kWh * 100

// --- Péage (classe 1) : €/km payant, déduit des tarifs officiels Vinci et APRR 2026 ---
// ponytail: un taux par autoroute, pas la grille gare par gare (Vinci ne la publie pas en données ouvertes)
const PEAGE_KM = { A6: .108, A7: .113, A8: .136, A9: .145, A10: .118, A11: .133, A61: .108, A62: .107, A71: .118, A89: .139 };
const PEAGE_AUTRE = .123;
const tauxPeage = (noms = []) => { for (const n of noms) { const r = PEAGE_KM[n.replace(/\s/g, '')]; if (r) return r; } return PEAGE_AUTRE; };

// Coût minimal (€ + temps) pour arriver à chaque borne avec chaque niveau de batterie
function aller(trajet, bornes, v, eurHeure, verrou) {
  const val = eurHeure / 60, obligatoire = new Set(verrou);
  const N = [{ km: 0, detourMin: 0, detourKm: 0 },
    ...[...bornes].sort((a, b) => a.km - b.km),
    { km: trajet.km, detourMin: 0, detourKm: 0 }];
  const fin = N.length - 1, table = x => N.map(() => new Float64Array(NIV + 1).fill(x));
  const A = table(Infinity), D = table(Infinity); // en arrivant, en repartant
  const venu = N.map(() => new Array(NIV + 1)), charge = N.map(() => new Int16Array(NIV + 1));
  const passer = s => !v.arretMin || s === NIV; // repartir sans charger : seulement sans durée minimale, ou batterie pleine
  // Charger de s à t coûte C[t] - C[s]. Une charge dure au moins v.arretMin minutes, sauf batterie pleine : des arrêts d'une minute
  // seraient parfois optimaux sur le papier. plafond[t] : niveau d'arrivée le plus haut qui permet de repartir à t, -1 si aucun.
  const recharge = i => {
    const C = new Float64Array(NIV + 1), M = new Float64Array(NIV + 1), plafond = new Int16Array(NIV + 1).fill(-1);
    for (let s = 0; s < NIV; s++) { const m = minutesPas(s * PAS, v, N[i].kw); M[s + 1] = M[s] + m; C[s + 1] = C[s] + v.batterie * PAS / 100 * N[i].prix + m * val; }
    for (let t = 1, s = -1; t <= NIV; t++) { while (s + 1 < t && M[t] - M[s + 1] >= (v.arretMin || 0)) s++; plafond[t] = t === NIV ? NIV - 1 : s; }
    return { C, plafond };
  };
  // Arrondis cumulés depuis le départ : couper un trajet en deux ne doit jamais faire gagner de batterie
  const pos = N.map(n => Math.round(pctPour(n.km, v) / PAS)), ecart = N.map(n => Math.round(pctPour(n.detourKm / 2, v) / PAS));
  const troncons = (i, f) => { // chaque prochain arrêt possible, sans sauter un arrêt obligatoire
    for (let j = i + 1; j <= fin; j++) {
      const conso = pos[j] - pos[i] + ecart[i] + ecart[j];
      f(j, conso, Math.ceil((j === fin ? v.arrivee : v.mini) / PAS) + conso, j === fin ? 0 : (N[j].detourMin + v.fixe) * val + (N[j].frais || 0));
      if (obligatoire.has(N[j].id)) break;
    }
  };
  A[0][Math.floor(v.depart / PAS)] = 0;
  for (let i = 0; i < fin; i++) {
    const { C, plafond } = i ? recharge(i) : {};
    for (let s = 0, k = 0, m = 0; s <= NIV; s++) {
      D[i][s] = i && !passer(s) ? Infinity : A[i][s]; charge[i][s] = s;
      if (i) for (; k <= plafond[s]; k++) if (A[i][k] - C[k] < A[i][m] - C[m]) m = k; // meilleure arrivée possible
      if (i && plafond[s] >= 0 && A[i][m] - C[m] + C[s] < D[i][s]) { D[i][s] = A[i][m] - C[m] + C[s]; charge[i][s] = m; }
    }
    troncons(i, (j, conso, bas, extra) => {
      for (let s = bas; s <= NIV; s++) {
        const c = D[i][s] + extra;
        if (c < A[j][s - conso]) { A[j][s - conso] = c; venu[j][s - conso] = [i, s]; }
      }
    });
  }
  return { N, fin, A, venu, charge, table, recharge, passer, troncons };
}

/* Meilleure façon de faire le trajet en minimisant  €  +  temps x valeur du temps.
   trajet   {km, min}
   bornes   [{id, km, detourMin, detourKm, prix, kw, frais}]  (frais = € fixes de l'arrêt, ex. péage de sortie)
   voiture  {batterie, conso, pmax, depart, mini, arrivee, fixe, arretMin}  (% ; fixe = minutes perdues par arrêt, arretMin = durée minimale d'une charge)
   verrou   ids des arrêts obligatoires
   Retour   {etapes, cout, frais, minutes, arrivee} ou null si infaisable. */
function optimiser(trajet, bornes, voiture, eurHeure, verrou = []) {
  const v = voiture, { N, fin, A, venu, charge } = aller(trajet, bornes, v, eurHeure, verrou);

  let s = -1;
  for (let k = 0; k <= NIV; k++) if (A[fin][k] < Infinity && (s < 0 || A[fin][k] < A[fin][s])) s = k;
  if (s < 0) return null;
  const etapes = [], arrivee = s * PAS;
  for (let [i, dep] = venu[fin][s]; i > 0;) {
    const arr = charge[i][dep];
    let min = 0;
    for (let k = arr; k < dep; k++) min += minutesPas(k * PAS, v, N[i].kw);
    const kwh = (dep - arr) * PAS / 100 * v.batterie;
    etapes.unshift({ borne: N[i], arrivee: arr * PAS, depart: dep * PAS, kwh, cout: kwh * N[i].prix, charge: min });
    [i, dep] = venu[i][arr];
  }
  return {
    etapes, arrivee,
    cout: etapes.reduce((t, e) => t + e.cout, 0),
    frais: etapes.reduce((t, e) => t + (e.borne.frais || 0), 0),
    minutes: trajet.min + etapes.reduce((t, e) => t + e.charge + e.borne.detourMin + v.fixe, 0),
  };
}

// Pour chaque borne : meilleur trajet complet qui s'y arrête. Map id -> { cout (€ + temps), utile (on y recharge vraiment) }, cout Infinity si impossible.
// Une passe aller et une passe retour, au lieu d'une optimisation par borne.
function coutsVia(trajet, bornes, v, eurHeure, verrou = []) {
  const { N, fin, A, table, recharge, passer, troncons } = aller(trajet, bornes, v, eurHeure, verrou), G = table(Infinity), via = new Map(); // G : reste à payer en arrivant
  G[fin].fill(0);
  for (let i = fin - 1; i > 0; i--) {
    troncons(i, (j, conso, bas, extra) => { for (let s = bas; s <= NIV; s++) G[i][s] = Math.min(G[i][s], extra + G[j][s - conso]); });
    let cout = Infinity, utile = false;
    const { C, plafond } = recharge(i), sans = G[i].slice(); // sans : repartir au même niveau
    for (let s = NIV, t = NIV, mieux = Infinity; s >= 0; s--) {
      for (; t > s && plafond[t] >= s; t--) mieux = Math.min(mieux, sans[t] + C[t]);
      if (!passer(s)) G[i][s] = Infinity;
      const ici = mieux - C[s] < G[i][s];
      if (ici) G[i][s] = mieux - C[s];
      if (A[i][s] + G[i][s] < cout) { cout = A[i][s] + G[i][s]; utile = ici; }
    }
    via.set(N[i].id, { cout, utile });
  }
  return via;
}

// S'arrêter juste après le départ, ou avec plus de 60 % de batterie : évité si l'attente ne coûte pas plus de 1 € (temps compris)
const tropTot = (b, v) => b.km < Math.max(20, (v.depart - 60) * v.batterie / v.conso);
function conseiller(trajet, bornes, v, eurHeure) {
  const tout = optimiser(trajet, bornes, v, eurHeure), tard = optimiser(trajet, bornes.filter(b => !tropTot(b, v)), v, eurHeure), prix = r => r.cout + r.frais + r.minutes * eurHeure / 60;
  return tard && prix(tard) - prix(tout) <= 1 ? tard : tout;
}

// Sans aucun arrêt : batterie restante à l'arrivée (null si elle est vide avant), et batterie au départ (par pas de 5 %) qui suffirait, null si même 100 % ne suffit pas
function sansRecharger(trajet, v) {
  let depart = null;
  for (let d = Math.ceil(v.depart / 5) * 5; d <= 100 && depart == null; d += 5) if (optimiser(trajet, [], { ...v, depart: d }, 0)) depart = d;
  return { arrivee: optimiser(trajet, [], { ...v, arrivee: 0 }, 0)?.arrivee ?? null, depart };
}

// Pourquoi une liste d'arrêts imposée ne passe pas : premier tronçon trop long, même en chargeant à 100 %.
function tronconImpossible(trajet, bornes, v) {
  const pts = [{ km: 0, detourKm: 0 }, ...[...bornes].sort((a, b) => a.km - b.km), { km: trajet.km, detourKm: 0 }];
  for (let i = 0, soc = v.depart; i < pts.length - 1; i++, soc = 100) {
    const km = pts[i + 1].km - pts[i].km + (pts[i].detourKm + pts[i + 1].detourKm) / 2;
    const seuil = i === pts.length - 2 ? v.arrivee : v.mini;
    if (soc - pctPour(km, v) < seuil) return { de: pts[i], a: pts[i + 1], km, possible: Math.max(0, (soc - seuil) * v.batterie / v.conso) };
  }
  return null;
}

// --- Trajet <-> texte pour l'adresse d'un lien ---
const encoderTrajet = t => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(t)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
// Un lien peut venir de n'importe où : on ne garde que les champs attendus, au bon type. null si illisible.
function decoderTrajet(txt) {
  try {
    const o = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(txt.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))));
    const num = (x, min, max) => { if (typeof x !== 'number' || !(x >= min && x <= max)) throw 0; return x; };
    const mot = x => { if (typeof x !== 'string' || !x) throw 0; return x.slice(0, 120); };
    const lieu = x => ({ nom: mot(x.nom), lat: num(x.lat, -90, 90), lon: num(x.lon, -180, 180) });
    const reglages = {};
    for (const [k, v] of Object.entries(o.reglages || {})) if (/^[a-zA-Z]{1,12}$/.test(k) && (typeof v === 'boolean' || Number.isFinite(v))) reglages[k] = v;
    return { nom: mot(o.nom), a: lieu(o.a), b: lieu(o.b), reglages, arrets: o.arrets.slice(0, 30).map(x => ({
      ...lieu(x), id: mot(x.id), reseau: mot(x.reseau), kw: num(x.kw, 1, 1000), ...(x.prix == null ? {} : { prix: num(x.prix, 0, 2) }), ...(x.perso === true ? { perso: true } : {}) })) };
  } catch { return null; }
}

// Google Maps limite les étapes d'un lien (3 dans un navigateur mobile, 9 ailleurs) : un long trajet donne plusieurs liens.
// Les suivants partent de la position du moment, puisqu'on les ouvre une fois à la borne.
function liensMaps(a, b, arrets, max, sansPeage) {
  const p = x => `${x.lat},${x.lon}`, points = [...arrets, b], liens = [];
  for (let i = 0; i < points.length; i += max + 1) {
    const bout = points.slice(i, i + max + 1), via = bout.slice(0, -1);
    liens.push({ de: i + 1, a: Math.min(i + max + 1, arrets.length), url: 'https://www.google.com/maps/dir/?' + new URLSearchParams({ api: 1, travelmode: 'driving', ...(sansPeage ? { avoid: 'tolls' } : {}),
      ...(i || a.nom === 'Ma position' ? {} : { origin: p(a) }), destination: p(bout.at(-1)), ...(via.length ? { waypoints: via.map(p).join('|') } : {}) }) });
  }
  return liens;
}

// Tracé compressé de Valhalla (« encoded polyline », 6 décimales)
function decoderTrace(txt) {
  const pts = []; let i = 0, lat = 0, lon = 0;
  const lire = () => { let n = 0, d = 0, o; do { o = txt.charCodeAt(i++) - 63; n |= (o & 31) << d; d += 5; } while (o >= 32); return n & 1 ? ~(n >> 1) : n >> 1; };
  while (i < txt.length) { lat += lire(); lon += lire(); pts.push({ lat: lat / 1e6, lon: lon / 1e6 }); }
  return pts;
}

if (typeof module !== 'undefined') module.exports = { decoderTrace, conseiller, tropTot, VOITURES, sansRecharger, liensMaps, lireTarif, optimiser, coutsVia, tronconImpossible, puissance, MG4, tauxPeage, encoderTrajet, decoderTrajet };
