// Articles regroupés (redirection 301, décision du 18/12/2026, étape 5.2).
// Règle : aucun article à plus de 200 impressions (seo-data/Pages.csv, export
// du 15/12/2026) n'est redirigé. Les fichiers .html restent dans le dépôt.
// Les mêmes redirections sont déclarées dans vercel.json ; cette liste sert à
// retirer les anciennes URL du sitemap et du listing du blog.
const REDIRECTED_ARTICLES = {
  'nettoyage-toiture-drone-vs-traditionnel.html': '/blog/nettoyage-toiture-par-drone-avantages.html',
  'toitures-inaccessibles-le-drone-comme-seule-solution-de-nett': '/blog/nettoyer-une-toiture-sans-monter-dessus-les-methodes-possibl',
  'nettoyage-de-toiture-par-drone-comment-les-gestionnaires-dac': '/blog/drone-nettoyage-toiture-copropriete-nacelle',
  'mousse-toiture-degats-traitement.html': '/blog/traitement-anti-mousse-de-toiture-quand-et-comment-lapplique',
  'prix-nettoyage-facade-par-drone.html': '/tarifs',
  'nettoyage-de-facades-de-batiments-publics-par-drone-le-choix': '/blog/nettoyage-de-facades-pour-les-mairies-et-communes-cadre-regl',
  'maintenance-batiments-publics-drone.html': '/blog/nettoyage-de-facades-pour-les-mairies-et-communes-cadre-regl',
  'marche-public-nettoyage-drone-collectivites.html': '/marches-publics.html',
  'nettoyage-de-facade-par-drone-vs-echafaudage-comparatif-cout': '/blog/drone-vs-nacelle-echafaudage-comparatif-couts-securite.html',
  'perche-telescopique-de-nettoyage-jusquou-peut-on-aller-pour-': '/blog/lance-perche-a-eau-pure-avantages-et-limites-pour-le-nettoya',
  'nettoyage-bardage-drone-btp-entreprises': '/blog/bardage-par-drone.html',
  'renovation-immobiliere-pourquoi-les-entreprises-btp-sous-tra': '/blog/sous-traitance-drone-renovation-facade.html',
  // Fusion des deux articles photogrammétrie (décision du 19/12/2026)
  'photogrammetrie-par-drone-comment-obtenir-un-releve-3d-preci': '/blog/photogrammetrie-par-drone.html',
}

function isRedirectedSlug(slug) {
  if (!slug) return false
  const s = String(slug).replace(/^\/?blog\//, '')
  return Object.prototype.hasOwnProperty.call(REDIRECTED_ARTICLES, s) ||
    Object.prototype.hasOwnProperty.call(REDIRECTED_ARTICLES, s + '.html')
}

module.exports = { REDIRECTED_ARTICLES, isRedirectedSlug }
