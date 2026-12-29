// node test.js
const a = require('assert'), { decoderTrace, conseiller, tropTot, VOITURES, sansRecharger, liensMaps, lireTarif, optimiser, coutsVia, tronconImpossible, puissance, MG4, tauxPeage, encoderTrajet, decoderTrajet } = require('./calcul.js');
const proche = (x, y, t = 1e-6) => a(Math.abs(x - y) <= t, `${x} != ${y}`);

for (const [t, p] of [['0,39€ / kWh', .39], ['HPC 49cts/Kwh', .49], ['59 cts/kWh', .59], ['0.69€ / kwh', .69],
  ['0,54 € TTC / kWh', .54], ['0,45 € HT / kWh', .54], ['0,399 e/ kwh', .399], ['{"fixedPrice":0,"energyPrice":0.55}', .55],
  ['entre 08:00 et 20:00 : 0.30€ par kwh de charge, 3.75€ par heure, sinon 0.25€ par kwh', .30]]) proche(lireTarif(t), p);
for (const t of [null, '', 'TRUE', 'https://apps.total-ev-charge.com', '3€ par heure', 'peuvent varier']) a.strictEqual(lireTarif(t), null);

const v = { batterie: 60, conso: 20, pmax: 150, depart: 80, mini: 10, arrivee: 20, fixe: 4 };
const t = { km: 320, min: 200 };
const chere = { id: 'chere', km: 150, detourMin: 1, detourKm: 0, prix: .6, kw: 300 };
const pasChere = { id: 'pasChere', km: 152, detourMin: 7, detourKm: 0, prix: .3, kw: 300 };
const ids = p => p.etapes.map(e => e.borne.id).join();

a.strictEqual(ids(optimiser(t, [chere, pasChere], v, 300)), 'chere');     // le temps prime
a.strictEqual(ids(optimiser(t, [chere, pasChere], v, 5)), 'pasChere');    // le prix prime
a.strictEqual(ids(optimiser(t, [chere, pasChere], v, 5, ['chere'])).includes('chere'), true); // arrêt imposé respecté

// Bilan énergie : 320 km x 0,2 = 64 kWh ; dispo de 80 % à 20 % = 36 ; reste 28 à acheter
const p = optimiser(t, [chere], v, 30);
proche(p.etapes[0].kwh, 28, .31); proche(p.cout, p.etapes[0].kwh * .6); a.strictEqual(p.arrivee, 20);
proche(p.minutes, 200 + 1 + 4 + p.etapes[0].charge);

// Borne lente : plus long que la rapide
a(optimiser(t, [{ ...chere, kw: 50 }], v, 30).minutes > p.minutes + 8);
// Assez de batterie : aucun arrêt
a.strictEqual(optimiser({ km: 100, min: 60 }, [chere], v, 30).etapes.length, 0);
// Infaisable, avec le tronçon fautif
a.strictEqual(optimiser(t, [], v, 30), null);
a.strictEqual(tronconImpossible(t, [], v).km, 320);
a.strictEqual(tronconImpossible(t, [chere], v), null);

// Un arrêt où l'on ne recharge pas n'est jamais conseillé (les arrondis par tronçon le rendaient parfois « rentable »)
for (const x of optimiser({ km: 400, min: 240 }, [{ ...chere, id: 'inutile', km: 30.6 }, { ...chere, km: 241.2 }], { ...v, depart: 90 }, 30).etapes) a(x.kwh > 0, 'arrêt sans recharge');

// Un péage de sortie élevé fait renoncer à la borne la moins chère
a.strictEqual(ids(optimiser(t, [chere, { ...pasChere, frais: 9 }], v, 5)), 'chere');

// MG4 : 10-80 % en 25 min sur une borne puissante (donnée constructeur)
let min = 0; for (let s = 10; s < 80; s += .5) min += MG4.batterie * .005 / puissance(s, MG4, 400) * 60;
proche(min, 25, .5);
proche(tauxPeage(['E 15', 'A 7']), .113); proche(tauxPeage(['A 40']), .123); proche(tauxPeage(), .123);

// Lien de partage : aller-retour fidèle, contenu douteux refusé ou nettoyé
const lien = { nom: 'Noël à Orange → été', a: { nom: 'Lyon', lat: 45.7, lon: 4.8 }, b: { nom: 'Nîmes', lat: 43.8, lon: 4.3 }, reglages: { depart: 90, froid: true },
  arrets: [{ nom: 'E.Leclerc', lat: 44.1, lon: 4.8, id: 'perso@1', reseau: 'E.Leclerc', kw: 150, prix: .25, perso: true }] };
a.deepStrictEqual(decoderTrajet(encoderTrajet(lien)), lien);
a(/^[\w-]+$/.test(encoderTrajet(lien)));
for (const x of ['', '%%%', 'abc', encoderTrajet(null), encoderTrajet({}), encoderTrajet({ ...lien, arrets: 'x' }), encoderTrajet({ ...lien, a: { nom: 'x', lat: '1', lon: 2 } }), encoderTrajet({ ...lien, b: { nom: 'x', lat: 99, lon: 2 } })]) a.strictEqual(decoderTrajet(x), null);
a.deepStrictEqual(decoderTrajet(encoderTrajet({ ...lien, reglages: { depart: 80, x: '<b>', 'a b': 1 }, autre: 1 })), { ...lien, reglages: { depart: 80 } });

// Pas d'arrêt d'une minute : chaque charge dure au moins arretMin (ou remplit la batterie), et un trajet faisable le reste
for (const arretMin of [0, 10, 20, 30]) for (let km = 150; km <= 900; km += 50) {
  const B = Array.from({ length: 18 }, (_, i) => ({ id: i, km: 50 * i + 27, detourMin: 1 + i % 4, detourKm: 1, prix: .3 + i % 5 * .06, kw: 200 })), w = { ...v, depart: 90, arretMin };
  const r = optimiser({ km, min: km * .6 }, B.filter(b => b.km < km), w, 30); a(r, `${km} km infaisable avec ${arretMin} min`);
  for (const e of r.etapes) a(e.charge >= arretMin - 1e-6 || e.depart === 100, `charge de ${e.charge} min`);
}

// Une borne choisie à la main sert vraiment, même quand une autre suffisait
for (const id of ['chere', 'pasChere']) for (const h of [5, 300]) { const e = optimiser(t, [chere, pasChere], { ...v, arretMin: 20 }, h, [id]).etapes; a.deepStrictEqual([e.length, e[0].borne.id, e[0].charge >= 20], [1, id, true]); }

// Force brute : l'optimiseur trouve bien le minimum parmi tous les sous-ensembles d'arrêts
const voiture = v; let g = 7; const alea = () => (g = g * 16807 % 2147483647) / 2147483647;
for (let n = 0; n < 40; n++) {
  const B = Array.from({ length: 6 }, (_, i) => ({ id: i, km: 40 + alea() * 420, detourMin: alea() * 10, detourKm: alea() * 6, prix: .25 + alea() * .5, kw: 50 + alea() * 300, frais: alea() < .5 ? 0 : alea() * 3 }));
  const v = { ...voiture, arretMin: n % 3 * 10 }, T = { km: 500, min: 300 }, h = 5 + alea() * 100, score = r => r ? r.cout + r.frais + r.minutes * h / 60 : Infinity;
  let best = Infinity;
  for (let m = 0; m < 64; m++) { const S = B.filter((_, i) => m >> i & 1); best = Math.min(best, score(optimiser(T, S, v, h, S.map(b => b.id)))); }
  const o = score(optimiser(T, B, v, h));
  a(o === best || Math.abs(o - best) < 1e-6, `${o} vs ${best}`);
  // Le classement des bornes donne le même coût qu'une optimisation complète par borne, y compris en ne gardant que les mieux classées
  const pris = n % 2 ? [3] : [], via = coutsVia(T, B, v, h, pris);
  for (const b of B) {
    const x = score(optimiser(T, B, v, h, [...pris, b.id])), y = via.get(b.id).cout + T.min * h / 60;
    a(x === y || Math.abs(x - y) < 1e-6, `via ${b.id} : ${x} vs ${y}`);
    const z = score(optimiser(T, B.filter(c => pris.includes(c.id) || via.get(c.id).cout <= via.get(b.id).cout + 1e-6), v, h, [...pris, b.id]));
    a(x === z || Math.abs(x - z) < 1e-6);
    const e = optimiser(T, B, v, h, [...pris, b.id])?.etapes.find(e => e.borne.id === b.id); if (e) a.strictEqual(via.get(b.id).utile, e.kwh > 0);
  }
}
// Google Maps : chaque arrêt apparaît une seule fois, dans l'ordre, sans dépasser la limite d'étapes
for (const max of [3, 9]) for (let n = 0; n <= 12; n++) {
  const pt = i => ({ nom: 'x', lat: i, lon: 0 }), S = Array.from({ length: n }, (_, i) => pt(i + 1)), q = liensMaps(pt(0), pt(99), S, max).map(l => new URL(l.url).searchParams);
  const via = q.map(s => s.get('waypoints')?.split('|') ?? []);
  a(via.every(v => v.length <= max)); a.strictEqual(q.length, Math.ceil((n + 1) / (max + 1)));
  a.deepStrictEqual(q.flatMap((s, i) => [...via[i], s.get('destination')]), [...S, pt(99)].map(x => `${x.lat},0`));
  a.deepStrictEqual(q.map(s => s.get('origin')), q.map((_, i) => i ? null : '0,0'));
}
// Sans recharger : reste à l'arrivée, et batterie au départ qui suffirait
for (const [km, depart, reste, assez] of [[150, 80, 30, 80], [200, 80, 13.5, 90], [230, 80, 3.5, 100], [320, 80, null, null]]) {
  const x = sansRecharger({ km, min: 200 }, { ...v, depart }); a.deepStrictEqual(x, { arrivee: reste, depart: assez });
}
// Trop tôt pour recharger : à moins de 20 km, ou avec plus de 60 % de batterie (ici 0,4 % au km)
for (const [km, depart, tot] of [[19, 30, true], [21, 30, false], [49, 80, true], [51, 80, false]]) a.strictEqual(tropTot({ km }, { batterie: 50, conso: 20, depart }), tot);
// Éviter une recharge trop tôt ne doit jamais coûter plus de 1 €
for (const [prix, choix] of [[.41, 'tard'], [.9, 'tot']]) a.strictEqual(ids(conseiller({ km: 250, min: 160 }, [{ ...pasChere, id: 'tot', km: 45, prix: .4 }, { ...pasChere, id: 'tard', km: 150, prix }], v, 30)), choix);
// Tracé compressé : encodé ici à la main, relu à l'identique (sud et ouest compris)
{
  const code = n => { let v = n < 0 ? ~(n << 1) : n << 1, s = ''; while (v >= 32) { s += String.fromCharCode((32 | v & 31) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  const P = [[45.7772, 3.0863], [45.764, 4.8357], [-1.5, -4.102]]; let av = [0, 0];
  const txt = P.map(p => { const e = p.map(x => Math.round(x * 1e6)), s = code(e[0] - av[0]) + code(e[1] - av[1]); av = e; return s; }).join('');
  a.deepStrictEqual(decoderTrace(txt), P.map(([lat, lon]) => ({ lat, lon })));
}
for (const x of [true, undefined]) a.strictEqual(new URL(liensMaps({ nom: 'x', lat: 1, lon: 1 }, { lat: 2, lon: 2 }, [], 3, x)[0].url).searchParams.get('avoid'), x ? 'tolls' : null);
a.deepStrictEqual(VOITURES['MG4 64 kWh'], [MG4.batterie, MG4.pmax, MG4.conso]); // les anciens réglages restent reconnus
for (const x of Object.values(VOITURES)) a(x.length === 3 && x[0] > 20 && x[1] > 30 && x[2] > 10 && x[2] < 35);
console.log('OK');
