-- 017 — Registre des sujets de Marco pour le plan SEO 3 mois (décision du 19/12/2026)
-- À exécuter à la main dans Supabase (SQL Editor), après relecture.
-- Additive : ajoute 5 colonnes facultatives à blog_topics et 18 sujets. Ne modifie
-- ni ne supprime aucun sujet existant.

-- 1) Colonnes du registre (vides pour les anciens sujets : Marco les traite comme avant)
alter table blog_topics add column if not exists kind text check (kind is null or kind in ('nouvel', 'amelioration'));
alter table blog_topics add column if not exists existing_path text;   -- article à améliorer (jamais de doublon)
alter table blog_topics add column if not exists service_page text;    -- page de service à mettre en lien
alter table blog_topics add column if not exists priority integer;     -- ordre de passage (1 = premier)
alter table blog_topics add column if not exists plan text;            -- origine du sujet

-- 2) Les 18 sujets, dans l'ordre de passage : les deux articles les plus vus,
--    puis les sujets 7 et 1, puis la liste dans l'ordre. Marco prend chaque
--    semaine au plus 1 amélioration et 1 nouvel article, toujours soumis à
--    votre approbation dans /admin/.
insert into blog_topics (topic, target_keyword, status, kind, existing_path, service_page, priority, plan) values
('Nettoyage de façade par drone : déroulement d''un chantier et comparaison des méthodes', 'comment se déroule un nettoyage de façade', 'pending', 'amelioration', '/blog/nettoyage-facade-par-drone-avantages-cout.html', '/nettoyage-facade', 1, 'Plan SEO 3 mois, article le plus vu (855 impressions)'),
('Nettoyer sa toiture par drone ou par une méthode traditionnelle : avantages et limites', 'nettoyage toiture drone ou méthode traditionnelle', 'pending', 'amelioration', '/blog/nettoyage-toiture-par-drone-avantages.html', '/nettoyage-toiture', 2, 'Plan SEO 3 mois, 2e article le plus vu (624 impressions)'),
('Traitement anti-mousse : saison et météo', 'traitement anti-mousse toiture quand', 'pending', 'amelioration', '/blog/traitement-anti-mousse-de-toiture-quand-et-comment-lapplique', '/nettoyage-toiture', 3, 'Plan SEO 3 mois, sujet n°7'),
('Perche, nacelle, cordiste ou drone pour les vitres en hauteur', 'nettoyage vitres en hauteur méthode', 'pending', 'amelioration', '/blog/perche-nacelle-cordiste-drone-nettoyage-hauteur.html', '/nettoyage-vitres-hauteur', 4, 'Plan SEO 3 mois, sujet n°1'),
('Location de nacelle pour une façade : coûts cachés', 'location nacelle nettoyage façade', 'pending', 'amelioration', '/blog/location-de-nacelle-pour-nettoyer-une-facade-couts-caches-et', '/nettoyage-facade', 5, 'Plan SEO 3 mois, sujet n°2'),
('Cordiste pour nettoyer une façade', 'cordiste nettoyage façade', 'pending', 'amelioration', '/blog/cordiste-pour-nettoyage-de-facade-quand-y-faire-appel-et-a-q', '/nettoyage-facade', 6, 'Plan SEO 3 mois, sujet n°3'),
('Échafaudage : autorisation de voirie, délais, coût', 'autorisation de voirie échafaudage', 'pending', 'nouvel', null, '/nettoyage-facade', 7, 'Plan SEO 3 mois, sujet n°4'),
('Ravalement obligatoire : communes et fréquence', 'ravalement de façade obligatoire', 'pending', 'nouvel', null, '/nettoyage-facade', 8, 'Plan SEO 3 mois, sujet n°5'),
('Nettoyage de façade en copropriété : devis, vote en AG, calendrier', 'nettoyage façade copropriété', 'pending', 'nouvel', null, '/nettoyage-facade', 9, 'Plan SEO 3 mois, sujet n°6'),
('Tuiles noircies, lichens, mousses', 'tuiles noircies', 'pending', 'amelioration', '/blog/tuiles-noircies-causes-risques-et-solutions-de-nettoyage', '/nettoyage-toiture', 10, 'Plan SEO 3 mois, sujet n°8'),
('Toiture en fibrociment et amiante', 'toiture fibrociment amiante', 'pending', 'nouvel', null, '/nettoyage-toiture', 11, 'Plan SEO 3 mois, sujet n°9'),
('Panneaux solaires : fréquence et méthode de nettoyage', 'fréquence nettoyage panneaux solaires', 'pending', 'amelioration', '/blog/nettoyage-panneaux-solaires-par-drone.html', '/solaire', 12, 'Plan SEO 3 mois, sujet n°10'),
('Bardage métallique industriel', 'nettoyage bardage métallique industriel', 'pending', 'amelioration', '/blog/bardage-par-drone.html', '/nettoyage-bardage', 13, 'Plan SEO 3 mois, sujet n°11'),
('Faire voler un drone sur un bâtiment : ce que le client vérifie', 'autorisation vol drone bâtiment', 'pending', 'nouvel', null, '/inspection-toiture', 14, 'Plan SEO 3 mois, sujet n°12'),
('Inspection de toiture après tempête ou grêle et assurance', 'inspection toiture après tempête', 'pending', 'nouvel', null, '/inspection-toiture', 15, 'Plan SEO 3 mois, sujet n°13'),
('Mesurer la surface d''une toiture par drone', 'mesurer surface toiture', 'pending', 'nouvel', null, '/cartographie-drone', 16, 'Plan SEO 3 mois, sujet n°14'),
('Hydrofuge façade et toiture après nettoyage', 'hydrofuge façade toiture', 'pending', 'nouvel', null, '/nettoyage-toiture', 17, 'Plan SEO 3 mois, sujet n°15'),
('Cahier des charges d''un marché public de nettoyage de façade', 'cahier des charges nettoyage façade marché public', 'pending', 'amelioration', '/blog/cahier-des-charges-marche-public-nettoyage-facade-drone.html', '/marches-publics', 18, 'Plan SEO 3 mois, sujet n°16');
