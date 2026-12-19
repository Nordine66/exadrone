// City-page rule (plan SEO 3 mois, étape 3.3, décision du 19/12/2026):
// no page per city by default. A city is flagged in the admin SEO section
// once the Search Console queries that contain it reach CITY_THRESHOLD
// impressions in the imported « Requêtes » export (export 3 months to match
// the rule). The admin only alerts: no page is ever created automatically.
// Pure functions, no network.

const CITY_THRESHOLD = 50
const CITY_PERIOD_NOTE = 'Règle : 50 impressions sur 3 mois. Exportez « 3 derniers mois » dans Search Console pour que le seuil corresponde.'

// Metropolitan prefectures (Corsica excluded: not served), large cities, and the
// communes around the Perpignan base (Pyrénées-Orientales, Aude).
const CITIES = [
  // Préfectures
  'Bourg-en-Bresse', 'Laon', 'Moulins', 'Digne-les-Bains', 'Gap', 'Nice', 'Privas', 'Charleville-Mézières', 'Foix', 'Troyes',
  'Carcassonne', 'Rodez', 'Marseille', 'Caen', 'Aurillac', 'Angoulême', 'La Rochelle', 'Bourges', 'Tulle', 'Dijon',
  'Saint-Brieuc', 'Guéret', 'Périgueux', 'Besançon', 'Valence', 'Évreux', 'Chartres', 'Quimper', 'Nîmes', 'Toulouse',
  'Auch', 'Bordeaux', 'Montpellier', 'Rennes', 'Châteauroux', 'Tours', 'Grenoble', 'Lons-le-Saunier', 'Mont-de-Marsan', 'Blois',
  'Saint-Étienne', 'Le Puy-en-Velay', 'Nantes', 'Orléans', 'Cahors', 'Agen', 'Mende', 'Angers', 'Saint-Lô', 'Châlons-en-Champagne',
  'Chaumont', 'Laval', 'Nancy', 'Bar-le-Duc', 'Vannes', 'Metz', 'Nevers', 'Lille', 'Beauvais', 'Alençon',
  'Arras', 'Clermont-Ferrand', 'Pau', 'Tarbes', 'Perpignan', 'Strasbourg', 'Colmar', 'Lyon', 'Vesoul', 'Mâcon',
  'Le Mans', 'Chambéry', 'Annecy', 'Paris', 'Rouen', 'Melun', 'Versailles', 'Niort', 'Amiens', 'Albi',
  'Montauban', 'Toulon', 'Avignon', 'La Roche-sur-Yon', 'Poitiers', 'Limoges', 'Épinal', 'Auxerre', 'Belfort', 'Évry-Courcouronnes',
  'Nanterre', 'Bobigny', 'Créteil', 'Cergy',
  // Other large cities
  'Le Havre', 'Reims', 'Brest', 'Villeurbanne', 'Aix-en-Provence', 'Boulogne-Billancourt', 'Saint-Denis', 'Argenteuil', 'Montreuil', 'Roubaix',
  'Tourcoing', 'Dunkerque', 'Antibes', 'Cannes', 'Béziers', 'Saint-Nazaire', 'Mérignac', 'Pessac', 'Lorient', 'Calais',
  'Bayonne', 'Biarritz', 'Sète', 'Narbonne', 'Arles', 'Fréjus', 'Hyères', 'Cholet', 'Saint-Malo', 'Vitry-sur-Seine',
  'Courbevoie', 'Rueil-Malmaison', 'Aubervilliers', 'Saint-Maur-des-Fossés', 'Issy-les-Moulineaux', 'Levallois-Perret', 'Neuilly-sur-Seine', 'Massy', 'Mulhouse', 'Thionville',
  // Around the Perpignan base (66, 11)
  'Canet-en-Roussillon', 'Argelès-sur-Mer', 'Saint-Cyprien', 'Céret', 'Prades', 'Rivesaltes', 'Elne', 'Thuir', 'Cabestany', 'Saint-Estève',
  'Le Barcarès', 'Saint-Laurent-de-la-Salanque', 'Port-Vendres', 'Collioure', 'Banyuls-sur-Mer', 'Font-Romeu', 'Ille-sur-Têt', 'Le Boulou', 'Pia', 'Bompas',
  'Limoux', 'Castelnaudary', 'Leucate', 'Gruissan', 'Lézignan-Corbières', 'Port-la-Nouvelle'
]

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[-'’]/g, ' ').replace(/\s+/g, ' ').trim()
// « tours » is also a common word (tours de bureaux): only « à Tours », « Tours 37 »…
const SPECIAL = { Tours: /(^| )(a|sur|de|vers) tours( |$)|(^| )tours (37|indre)/ }
const CITY_RES = CITIES.map(name => ({ name, re: SPECIAL[name] || new RegExp(`(^| )${fold(name)}( |$)`) }))

// Pages that already exist for a city (no alert needed, shown as « page existante »).
const CITY_PAGES = { Paris: '/nettoyage-drone-paris', Perpignan: '/nettoyage-drone-perpignan' }

// rows: [{ cle, clics/clicks, impressions, position }] from an imported « Requêtes » export.
function cityDemand(rows, threshold = CITY_THRESHOLD) {
  const byCity = {}
  for (const r of rows || []) {
    const q = fold(r.cle)
    for (const c of CITY_RES) {
      if (!c.re.test(q)) continue
      const e = byCity[c.name] = byCity[c.name] || { city: c.name, impressions: 0, clicks: 0, queries: [] }
      e.impressions += Number(r.impressions) || 0
      e.clicks += Number(r.clicks ?? r.clics) || 0
      e.queries.push({ cle: r.cle, impressions: Number(r.impressions) || 0, position: r.position })
    }
  }
  return Object.values(byCity)
    .map(e => ({ ...e, queries: e.queries.sort((a, b) => b.impressions - a.impressions).slice(0, 5), page: CITY_PAGES[e.city] || null, alert: e.impressions >= threshold && !CITY_PAGES[e.city] }))
    .sort((a, b) => b.impressions - a.impressions)
}

module.exports = { CITY_THRESHOLD, CITY_PERIOD_NOTE, CITIES, cityDemand, fold }
