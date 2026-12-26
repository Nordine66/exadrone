// Test à blanc du filtre de taille d'Alice : lit BOAMP, applique le filtre de
// pertinence existant puis le gabarit de taille. Aucune écriture, aucun email.
// node scripts/alice-size-dry-run.js [--days=14]
const { fetchAll, normalize } = require('../lib/alice/boamp')
const { classify: relevant, serverWhere } = require('../lib/alice/filter')
const size = require('../lib/alice/size')
const days = Number((process.argv.find(a => a.startsWith('--days=')) || '').split('=')[1]) || 14
const today = new Date().toISOString().slice(0, 10)
;(async () => {
  const from = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10)
  const { records } = await fetchAll(serverWhere(from))
  const items = records.map(r => { const n = normalize(r); return { n, c: relevant(n), z: size.classify(size.extractAmounts(r.donnees)) } }).filter(i => i.c.keep && i.c.kind === 'tender')
  const report = (label, list) => {
    const kept = list.filter(i => !['hors_gabarit', 'inconnu'].includes(i.z.size_class))
    const unknown = list.filter(i => i.z.size_class === 'inconnu'), excluded = list.filter(i => i.z.size_class === 'hors_gabarit')
    console.log(`\n══ ${label} : ${list.length} appel(s) d'offres pertinents ══`)
    console.log(`Gardés avec montant : ${kept.length} (dont cœur de cible ${list.filter(i => i.z.size_class === 'cible').length}) · « montant non indiqué » (gardés, classés après) : ${unknown.length} · Hors gabarit (exclus du récapitulatif) : ${excluded.length}`)
    return { kept, unknown, excluded }
  }
  report(`Avis publiés aujourd'hui (${today})`, items.filter(i => i.n.published === today))
  const r = report(`Fenêtre de ${days} jours (${from} → ${today})`, items)
  const ex = [...r.kept, ...r.excluded, ...r.unknown.filter(i => /lots|total/.test(i.z.amount_label)), ...r.unknown].filter((x, i, a) => a.indexOf(x) === i).slice(0, 5)
  console.log('\n══ 5 exemples ══')
  ex.forEach(i => console.log(`- [${size.CLASS_LABEL[i.z.size_class]}] ${i.n.objet.slice(0, 110)} — ${i.n.buyer || '—'} (${i.n.published})\n  Montant : ${i.z.amount_label}\n  ${i.n.url}`))
  console.log('\nAucune écriture en base, aucun email.')
})().catch(e => { console.error(e); process.exit(1) })
