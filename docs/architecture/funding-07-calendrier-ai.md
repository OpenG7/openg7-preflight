# FUNDING-07 — Calendrier AI et convoyeurs éditoriaux

Audit de phase 0 du 19 décembre 2026, à partir de la
[proposition](../openg7-funding-convoyeurs-editoriaux.md). Révisions locales
inspectées dans Preflight (`3c736af`) et Funding (`8fddd127`, branche
`fix/publication-chain-motors`). Le comportement déployé et la fréquence des
cas décrits restent à mesurer.

## Décision proposée

**Corriger d’abord la sélection des dates dans Funding.** Sur un dossier
synthétique, le calendrier écarte trois dates libres avant l’échéance et conclut
qu’aucune date ne convient. Cette décision intervient avant l’appel à Preflight.
Le premier incrément peut rétablir les choix sans toucher au contrat IA,
aux réservations existantes ou à la diffusion.

La cible est une file de prestations admissibles par destination. Le flux
continu utilise les intervalles libres à partir de maintenant. Le flux planifié
protège les rendez-vous et leurs fenêtres. Les deux partagent l’occupation du
calendrier Funding. Une place libre peut rester vide. Aucun contenu ne doit être
produit pour remplir la grille.

## Pourquoi le modèle reçoit parfois une seule date

Dans Funding, `apps/funding-api/src/preflight/calendar-options.ts` contient
deux décisions distinctes.

1. `prepareCalendarRequest` conserve le créneau déjà lié au brouillon ou au
   lot. À défaut, il place jusqu’à quatre lots collectifs compatibles devant
   les récurrences libres, puis coupe la liste à quatre. L’exclusion de
   l’ancienne date en replanification et le filtre d’échéance viennent ensuite.
2. `allocateCalendarOptions` garantit une date distincte par obligation du
   dossier pour un même flux et un même instant. Après cette affectation,
   les dates encore libres vont au premier élément compatible. Un échec
   d’affectation bloque la demande entière.

Une date fixe, une échéance proche ou le maintien des autres choix lors d’une
replanification peuvent justifier une option unique. L’indicateur `only` de
`calendar-observation.ts` décrit les options envoyées. Il ne prouve pas que
toutes les disponibilités ont été examinées.

### Reproduction en mémoire

Appel de `prepareCalendarRequest` avec réponses SQL synthétiques, sans serveur.
Horloge au 1er janvier 2030 à 13 h UTC, horizon de 14 jours, récurrence
quotidienne à midi UTC sur `openg7:facebook`, lots partagés à 16 h, aucun
brouillon fixé ni livraison concurrente. J désigne le jour du calcul.
Les échéances tombent à 23 h UTC.

| Obligations du même flux | Échéance | Lots partagés | Récurrences libres avant échéance | Résultat observé |
| --- | --- | --- | ---: | --- |
| 1 | J+3 | Aucun | 3 | 3 options |
| 1 | J+3 | J+1, J+6, J+7, J+8 | 3 | 1 option |
| 1 | J+3 | J+5 à J+8 | 3 | `CALENDAR_NO_AVAILABLE_SLOT` |
| 2 | J+12 | Aucun | 12 | 3 et 1 options |
| 4 | J+12 | Aucun | 12 | 1 option chacune |
| 5 | J+12 | Aucun | 12 | `CALENDAR_NO_AVAILABLE_SLOT` |

Les dernières lignes éprouvent l’algorithme avec des obligations distinctes.
Elles ne présument pas qu’une offre commerciale active crée cinq bénéfices sur
le même flux. Ces essais isolent le choix des dates, sans valider les requêtes
SQL, l’admissibilité commerciale ou une réservation concurrente.

## Cartographie du parcours actuel

Les chemins de cette table sont relatifs à `apps/funding-api/src/` dans
`openg7-funding-platform`. Les étapes décrivent des responsabilités distinctes.
La préparation privée et la réservation peuvent précéder l’adoption du texte.

| Étape | Fichiers Funding | Comportement à conserver |
| --- | --- | --- |
| Engagement et périmètre | `preflight/calendar-basis.ts`, `preflight/calendar-source.ts` | Prochain passage par canal, cible et bénéfice parmi les obligations `pending` ou `blocked`. Vérification du consentement, de l’engagement actif et des versions par obligation. Le Web est hors calendrier social. |
| Import éditorial | `preflight/repository.ts`, `preflight/workshop.ts`, `preflight/calendar-ai-queue.ts` | Import privé et création transactionnelle de `calendar_ai_jobs`, dédupliquée par tenant et mission parente. |
| Dates et lots | `preflight/calendar-options.ts`, `preflight/calendar-reservation-policy.ts`, `publication-automation/policy.ts` | Dates fixes, lots collectifs ouverts de même format avec place pour un partenaire distinct, récurrences locales futures et échéance. |
| Relais et contrôle | `preflight/calendar-relay.ts`, `preflight/result-import.ts`, `preflight/calendar-plan.ts` | Demande persistée, identifiants stables au rejeu, bail et jeton de tentative. Vérification du tenant, de la source, des empreintes, de la provenance et d’un choix autorisé par obligation. Relecture des disponibilités au retour. |
| Confirmation humaine | `admin-identity/policy.ts`, `preflight/workshop-routes.ts`, `preflight/calendar-confirmation.ts` | Opérateur ou propriétaire, confirmation explicite, requête idempotente, empreinte du plan, verrous et revalidation. Création ou réutilisation du créneau et du lot, reçu dans `calendar_ai_reservations` et audit. |
| Nouvelle proposition | `preflight/calendar-replan.ts`, `preflight/calendar-job.ts`, `preflight/calendar-relay.ts` | Cible non fixe et non réservée, nouvelle mission, ancienne date exclue. Les réservations actives restent en place. Une relance échouée peut restituer le plan antérieur, à revalider. |
| Calendrier manuel | `fund-publication-calendar.repository.ts`, `publication-series.repository.ts` | Créneaux, affectations et séries quotidiennes avec prévisualisation des conflits. Le marquage manuel `published` ne suffit pas à prouver une diffusion externe. |
| File éditoriale native | `publication-automation/preparation-sources.ts`, `publication-automation/preparation.ts`, `publication-automation/preparation-opportunity.ts` | Brouillons triés par création puis identifiant, lecture bornée à 400 candidats, formats et capacité. Respect des réservations assistées. `nextOpportunity` estime une possibilité sans prendre de place. |
| Autorisation et exécution | `publication-automation/commands.ts`, `publication-automation/claims.ts`, `publication-automation/delivery-worker.ts`, `publication-automation/delivery-execution.ts` | Autorisation distincte sur la version exacte. Le worker prend une livraison approuvée et échue sur un flux actif, puis revalide avant l’envoi. |
| Résultat et preuve | `publication-automation/delivery-outcomes.ts`, `publication-automation/reconciliation.ts`, `sponsorship-fulfilment/evidence.ts` | Observation fournisseur, finalisation et preuve par obligation. Un résultat incertain exige rapprochement avant reprise. La simulation ne solde aucune obligation commerciale. |

Les types publics Funding sont dans `packages/funding-core/src/calendar-ai.ts`
et `packages/funding-core/src/publication-automation.ts`. Les migrations 078 à
082 de `apps/funding-api/migrations/` couvrent relais, reçus, provenance et reprise.

Dans `apps/funding-web/src/app/features/funding/components/`, réutiliser
`admin-sponsors/admin-publication-chain.component.ts` et
`admin-sponsors/publication-calendar-cards.ts` pour les actions par obligation,
`admin-publications/admin-publication-calendar.component.ts` pour les dates,
`engine-supervision/engine-calendar-ai.component.ts` pour la provenance et
`engine-supervision/sandbox-publication-motors.ts` pour les états du bac à sable.
La chronologie future doit lire les décisions du serveur.

## Ce que Preflight peut préparer et évaluer

Les deux [workflows](../../packages/engine/src/workflows.ts) Funding sont
distincts. La file pg-boss exécute des tâches de préparation. L’ordre des
diffusions reste sous le contrôle de Funding.

| Sujet | Aujourd’hui | Évolution proposée |
| --- | --- | --- |
| Contenu commun | [Préparation éditoriale](../../packages/engine/src/editorial.ts) avec variantes par destination, informations manquantes, droits média et `publicationAuthorized: false`. | Signaler lacunes factuelles, incohérences entre variantes et adaptations nécessaires. Funding revalide la version adoptée, les droits et la modération. |
| Flux continu | Le calendrier reçoit des dates par dossier, sans ancienneté ni historique des reports. | Évaluer la complétude et le risque de répétition à partir de faits minimisés disponibles. Laisser Funding départager les candidats admissibles et protéger les plus anciens. |
| Flux planifié | Une date déjà liée reste fixe. Le contexte calendrier ne décrit ni le rendez-vous ni sa fenêtre. | Préparer les variantes avant le rendez-vous et signaler un contenu incomplet ou périmé. Funding protège la fenêtre et décide du traitement d’un retard. |
| Qualité | [Évaluations humaines versionnées](../../packages/engine/src/quality-service.ts) de l’exactitude, la pertinence, la rédaction, l’utilité et la satisfaction. Aucun retour automatique de satisfaction depuis Funding identifié. | Comparer qualité et retouches par type de flux, séparément de la ponctualité. Une note ne donne aucun droit de publication. |

Le [contrat calendrier v1](../../packages/contracts/src/calendar.ts) accepte
1 à 20 obligations et 1 à 4 options chacune, avec identifiant, date UTC, flux
et fuseau. Les [fournisseurs](../../packages/ai/src/index.ts) OpenAI et Cohere
produisent un brouillon dont le corps JSON contient `itemId`, `optionId` et
`reason`. Le mock choisit la première option, qui peut être un lot partagé
plus tardif. Ce mode simulé est interdit en production.

Le schéma de sortie seul accepte des identifiants répétés ou inconnus.
Le [worker](../../packages/engine/src/worker.ts) contrôle l’enveloppe et la
provenance. Funding rejette les incohérences dans `validateCalendarPlan`.
Ajouter un contrôle contre le contexte avant `review_ready` dans Preflight
améliorerait le diagnostic tout en conservant le contrôle indépendant Funding.

## Risques et choix à valider avant le flux continu

- **Cadence et comptes partagés.** Les quatre flux OpenG7 et OpenG20 sur
  Facebook et LinkedIn ont des réglages par destination, une heure locale et
  un horizon de 1 à 28 jours. `publication-automation/account-reservations.ts`
  impose un intervalle technique de 60 secondes en mode réel, zéro en simulation.
  Proposer six minutes éditoriales configurables par flux. Conserver les
  contraintes du compte canonique partagé et rendre toute coordination globale
  explicite. Une cadence mondiale réduirait aussi la capacité des comptes indépendants.
- **Collisions.** Le calcul initial compare surtout flux et instant exact.
  La confirmation de nouvelles places consulte aussi
  `publication-automation/preparation-calendar.ts` pour le compte effectif.
  Réutiliser cette lecture dès la projection, avec une marge de part et d’autre
  de l’horizon. Revalider sous verrou au moment de confirmer. Pour un bulletin
  à 18 h et un minimum symétrique de six minutes, 17 h 54 et 18 h 06 restent
  possibles si les autres règles le permettent. Écarter 17 h 55 et 18 h 05.
- **Équité et capacité.** L’ordre des demandes IA, celui des brouillons et
  celui des livraisons diffèrent. Un collectif incomplet peut attendre malgré
  des dates libres. Conserver l’âge initial, compter les reports motivés et
  signaler les échéances menacées. Décider du seuil d’intervention humaine.
  Une pause d’envoi doit rester visible même si la préparation privée continue.
- **Reprise et confidentialité.** Préserver les demandes en vol et leurs
  empreintes. Ne jamais réécrire les réservations ni rejouer une diffusion
  incertaine. Limiter les données envoyées au modèle à une liste explicite
  par workflow, sans coordonnées, compte technique ou données de paiement.
  Une panne IA bloque aujourd’hui une nouvelle demande ou laisse un ancien plan.
  Une proposition déterministe de secours nécessitera une provenance explicite.

## Plan progressif

| Étape | Travail et condition de passage |
| --- | --- |
| 1. Fiabiliser la sélection | Appliquer le correctif limité ci-dessous. Mesurer les options avant et après filtrage, par motif, sur données synthétiques. |
| 2. Modéliser et projeter | Décrire chaque convoyeur à partir du flux et du compte existants. Simuler en lecture seule un horizon glissant, les plages locales, les changements d’heure, les séries et les réservations. Aucun déplacement de date confirmée. |
| 3. Organiser la file | Étendre la file native avec ancienneté, reports, échéances et blocages. Vérifier les arrivées simultanées, la saturation, les lots incomplets et la file vide sans contenu artificiel. |
| 4. Comparer les solutions | Établir une référence déterministe hors IA. Si plusieurs choix existent, expérimenter un contexte versionné commun aux deux dépôts, avec motifs, alternatives et compromis. Contrôler les réponses invalides et le secours en cas de panne. |
| 5. Sécuriser la confirmation | Tester concurrence entre séries, réservation assistée et préparation native sur PostgreSQL isolé. Vérifier un seul gagnant par place incompatible, les rejets de version et le rejeu exact du reçu. |
| 6. Simuler et rendre visible | Étendre la sandbox et la chronologie accessible aux deux flux. Simuler comptes partagés, panne du moteur, réponse perdue et redémarrage. Distinguer proposition, réservation, autorisation, résultat et preuve. |
| 7. Évaluer et activer | Rejouer les mêmes arrivées avec et sans IA. Comparer attente moyenne et maximale, reports par commanditaire, échéances, violations, validité, stabilité, latence et coût. Exiger zéro violation des contraintes dures. Activer par destination après validation, avec retour au calcul antérieur sans toucher aux reçus. |

## Premier incrément soumis à validation

**Périmètre Funding uniquement**, dans `apps/funding-api/src/preflight/calendar-options.ts`.
Pour les nouvelles demandes, appliquer l’échéance et l’exclusion de replanification
avant le plafond de quatre, y compris avant le `LIMIT` SQL des lots partagés.
Compléter avec les récurrences libres en préservant la priorité des lots
compatibles. Garder les dates fixes et les autres choix d’une relance intacts.
Conserver l’affectation distincte actuelle dans ce premier correctif.

Critères à ajouter dans `tests/calendar-ai.test.mjs` et
`tests/integration/calendar-ai.integration.mjs` de Funding.

- Les trois premières lignes de la reproduction donnent respectivement
  **3, 4 et 3 options**. Une date exclue ne masque plus la suivante.
- Un créneau fixe reste unique. Une échéance réellement impossible bloque
  la demande. Aucune option inventée, dupliquée ou hors délai.
- Même contrat v1, au plus quatre options par obligation. Le rejeu d’une
  demande déjà persistée garde son contenu et ses identifiants. Aucune
  réservation, autorisation ou diffusion par ce calcul.

Traiter ensuite la concurrence entre obligations du même dossier en cherchant
une affectation sur un ensemble borné plus large avant de réduire à quatre
options par obligation. Valider la répartition des alternatives avec les cas
à deux, quatre et cinq obligations. Cette décision d’équité est indépendante
du correctif d’échéance.

## Portée des vérifications

Le test calendrier de `tests/ai.test.ts` passe avec fournisseur simulé et
réponse HTTP injectée. Dans Funding, les 12 tests de `tests/calendar-ai.test.mjs`,
`tests/publication-feed-settings.test.mjs` et `tests/publication-series.test.mjs`
passent sur les sources TypeScript transpilées en mémoire sous Node 24.21.
Le lancement initial sur le `dist` local échoue au chargement du calendrier
sur une double déclaration de `SPONSOR_SCORE_BASE` dans un ancien artefact.
Ce résultat ne qualifie pas un build propre sous Node 22.

Les scénarios Funding de `tests/integration/calendar-ai-handoff.integration.mjs`
et `tests/integration/publication-preparation-calendar.integration.mjs`
documentent notamment la capacité collective et les comptes partagés.
Aucune exécution PostgreSQL, recette interapplications, inférence payante
ou publication réelle pendant cet audit.
