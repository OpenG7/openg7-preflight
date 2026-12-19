# OpenG7 Funding — Transformation du Calendrier AI en orchestrateur de convoyeurs éditoriaux

Prompt de transmission architectural et fonctionnel conçu pour qu'un nouveau modèle puisse reprendre le développement d'OpenG7 Funding, comprendre la vision de la raffinerie économique et réaliser cette transformation progressivement, sans déstabiliser les acquis.

# Mission : transformer OpenG7 Funding en chaîne de production éditoriale continue

Tu interviens dans un écosystème logiciel existant nommé OpenG7, et plus particulièrement dans OpenG7 Funding Platform.

Avant de modifier le code, tu dois comprendre la vision produit, examiner l'architecture existante, identifier les mécanismes réutilisables et établir un plan de développement progressif.

Il ne s'agit pas de reconstruire Funding, mais de faire évoluer ses capacités opérationnelles tout en préservant les fonctionnalités, les règles métier et les garanties existantes.

## 1. Vision fondamentale : la raffinerie économique

OpenG7 Funding doit être considéré comme une raffinerie économique.

Les contributions et les commandites constituent les ressources entrantes. La plateforme transforme progressivement ces ressources en engagements contractuels, prestations éditoriales, autorisations, publications et preuves de réalisation.

Les réseaux sociaux constituent certaines des destinations finales de cette chaîne de production.

Le fonctionnement recherché est celui d'une usine équipée de plusieurs convoyeurs.

Chaque publication représente une unité de production qui circule dans cette infrastructure jusqu'à sa diffusion.

Nous ne construisons pas simplement un calendrier de publications. Nous construisons une chaîne de production éditoriale continue.

## 2. Transformation recherchée

### Fonctionnement actuel à examiner

Le Calendrier AI semble actuellement recevoir des créneaux présélectionnés par un algorithme.

Dans certaines situations, une seule option est transmise au modèle d'IA, ce qui limite sa capacité d'optimisation.

Cette approche permet de choisir une disponibilité technique, mais ne permet pas nécessairement d'optimiser l'ensemble du flux éditorial.

### Fonctionnement cible

Le Calendrier AI doit évoluer vers un orchestrateur capable de comprendre l'état des convoyeurs, d'évaluer les prestations en attente et de recommander leur position dans le flux de diffusion.

Le système doit fonctionner à partir de l'instant présent, selon un horizon temporel glissant, et non uniquement à partir d'événements prédéfinis plusieurs jours à l'avance.

## 3. Les deux catégories de flux

### A. Flux continu

Le flux continu accueille les prestations qui ne nécessitent pas de rendez-vous éditorial précis.

Exemples :

- Publications individuelles de commanditaires.
- Publications collectives.
- Présentation des bâtisseurs.
- Communications promotionnelles admissibles.

Les prestations sont intégrées dans une file d'attente.

La cadence initiale est de six minutes entre les publications, mais cette valeur doit être configurable.

Six minutes représentent un intervalle minimal de référence et non une obligation de publier toutes les six minutes.

Le système ne doit jamais générer artificiellement du contenu pour remplir les espaces disponibles.

La file doit suivre initialement une stratégie FIFO, avec des mécanismes d'optimisation encadrés et une protection contre le report indéfini des prestations.

### B. Flux planifié

Le flux planifié accueille les publications associées à un rendez-vous éditorial.

Exemples :

- Bulletin de nouvelles à 18 h.
- Annonce officielle.
- Publication événementielle.
- Communication liée à une échéance contractuelle.

Ces publications peuvent disposer de créneaux fixes ou de fenêtres horaires protégées.

Le flux continu doit s'organiser autour de ces engagements, sans provoquer de collision ni déplacer arbitrairement les publications déjà réservées.

## 4. Les convoyeurs de destination

Prévoir une architecture permettant de représenter plusieurs convoyeurs indépendants.

Exemples :

- OpenG7 — Facebook.
- OpenG7 — LinkedIn.
- OpenG20 — Facebook.
- OpenG20 — LinkedIn.

Chaque convoyeur peut disposer de ses propres paramètres :

- Destination et compte de publication.
- Cadence minimale.
- Plages horaires admissibles.
- Fuseau horaire.
- Capacité maximale.
- Événements planifiés.
- État opérationnel.
- Contraintes éditoriales.
- Politique de priorisation.

La configuration doit également pouvoir prendre en charge une politique globale de coordination entre destinations.

Ne pas supposer que la cadence de six minutes est nécessairement mondiale ou commune à tous les convoyeurs. Examiner le modèle existant et rendre cette politique explicite.

## 5. Répartition des responsabilités

L'architecture doit préserver une séparation claire entre les responsabilités.

| Composant | Responsabilité |
|---|---|
| Preflight | Préparer les contenus et évaluer leur qualité. |
| Ordonnanceur | Calculer les créneaux techniquement admissibles. |
| Calendrier AI | Comparer les possibilités et recommander un positionnement. |
| Validateur métier | Vérifier la conformité des propositions. |
| Administration | Confirmer les réservations et autoriser les diffusions. |
| Convoyeur | Gérer l'acheminement des prestations admissibles. |
| Moteur de publication | Exécuter les diffusions. |
| Audit | Enregistrer les décisions, opérations et preuves. |

L'IA agit comme un optimiseur et non comme une autorité administrative.

## 6. Cycle de vie des prestations

Préserver les distinctions entre les états suivants, en les associant aux véritables modèles métier existants :

1. Prestation convenue.
2. Préparation éditoriale.
3. Proposition de créneau.
4. Réservation confirmée.
5. Autorisation administrative de diffusion.
6. Mise en file d'exécution.
7. Diffusion.
8. Confirmation du résultat.
9. Enregistrement de la preuve.

Une réservation ne constitue pas une autorisation de diffusion.

Une contribution payée ne constitue pas une prestation réalisée.

Une proposition éditoriale reçue ne constitue pas automatiquement une validation.

Une prestation non admissible ne doit jamais être diffusée pour maintenir artificiellement la cadence.

## 7. Nouvelle responsabilité du Calendrier AI

Le modèle d'IA doit recevoir suffisamment de contexte pour effectuer une véritable optimisation.

Ce contexte peut comprendre :

- L'instant présent.
- Les paramètres des convoyeurs.
- Les prestations en attente.
- Leur ancienneté.
- Les créneaux disponibles.
- Les réservations existantes.
- Les événements éditoriaux.
- Les échéances.
- Les destinations.
- Les contraintes de publication.
- Les indicateurs de visibilité disponibles.
- Les reports précédents.

Le modèle doit pouvoir évaluer :

- L'espacement entre publications.
- La visibilité individuelle des commanditaires.
- La complémentarité entre Facebook et LinkedIn.
- La saturation potentielle des audiences, lorsque des données pertinentes existent.
- Les priorités éditoriales.
- L'équité de traitement.
- Le respect des engagements.

Ne pas présenter au modèle une seule option lorsqu'il existe plusieurs possibilités admissibles.

Inversement, ne jamais inventer de possibilités pour donner artificiellement une latitude décisionnelle à l'IA.

## 8. Architecture hybride : algorithme et intelligence artificielle

Privilégier une architecture dans laquelle :

1. Un algorithme déterministe produit les créneaux admissibles.
2. Le modèle d'IA compare les possibilités.
3. Le modèle recommande un créneau et fournit une justification structurée.
4. Un validateur indépendant contrôle la recommandation.
5. Une décision administrative confirme la réservation.
6. Les mécanismes existants contrôlent l'autorisation et l'exécution.

Le modèle ne peut pas contourner :

- Les contraintes temporelles.
- Les permissions.
- Les engagements contractuels.
- Les réservations existantes.
- Les politiques de diffusion.
- Les règles propres aux destinations.

Prévoir un fonctionnement déterministe de secours lorsque le fournisseur IA est indisponible.

Les réponses du modèle doivent être structurées, typées, validées et traçables.

Ne pas rendre cette architecture dépendante exclusivement de Cohere Command A+. Le système doit pouvoir accueillir d'autres fournisseurs ou modèles.

## 9. Développement progressif

### Phase 0 — Audit et compréhension

Avant toute modification :

- Lire les instructions et la documentation du repository.
- Identifier les composants du Calendrier AI.
- Examiner les modèles de prestations et de créneaux.
- Identifier les mécanismes de réservation.
- Examiner les files d'attente et les processus de diffusion.
- Identifier les règles de validation et d'autorisation.
- Comprendre les mécanismes de simulation.
- Repérer les dépendances entre les modules.

Produire une cartographie de l'existant avec les chemins relatifs réels des fichiers concernés.

Ne pas commencer une refonte avant d'avoir compris les responsabilités actuelles.

### Phase 1 — Modélisation des convoyeurs

Introduire progressivement le concept de convoyeur dans le domaine métier.

Définir les paramètres nécessaires à sa représentation et à son fonctionnement.

Réutiliser les entités existantes lorsqu'elles remplissent déjà une partie de ces responsabilités.

Préserver une compatibilité avec les prestations et réservations actuelles.

À cette étape, ne pas modifier les mécanismes de diffusion en production.

### Phase 2 — Ordonnanceur déterministe

Construire ou faire évoluer le mécanisme capable de :

- Générer des créneaux à partir de l'instant présent.
- Respecter la cadence configurable.
- Prendre en compte les réservations existantes.
- Respecter les créneaux fixes des publications planifiées.
- Identifier les collisions.
- Retourner plusieurs possibilités admissibles.
- Respecter les fuseaux horaires.
- Préserver les engagements déjà confirmés.

Commencer par une stratégie déterministe simple et testable.

Cette phase doit fonctionner sans intelligence artificielle.

### Phase 3 — Gestion de la file d'attente

Introduire progressivement les mécanismes de :

- Mise en attente des prestations.
- Ordonnancement FIFO initial.
- Gestion de l'ancienneté.
- Identification des prestations admissibles.
- Protection contre les reports indéfinis.
- Gestion des échéances.
- Gestion des blocages.
- Estimation des prochaines disponibilités.

Une nouvelle prestation ne doit pas déplacer arbitrairement une réservation confirmée.

### Phase 4 — Optimisation par le Calendrier AI

Faire évoluer le contrat d'entrée du modèle pour lui fournir un contexte plus riche.

L'intégration doit permettre au modèle de comparer les créneaux réellement admissibles et de retourner une recommandation structurée.

La réponse devrait notamment pouvoir représenter :

- L'identifiant de la prestation.
- L'identifiant du convoyeur.
- Le créneau recommandé.
- Les autres possibilités pertinentes.
- Les motifs de la recommandation.
- Les éventuels compromis.
- Les données utilisées pour prendre la décision.

Le serveur doit valider que le créneau recommandé appartient toujours aux possibilités admissibles avant toute réservation.

### Phase 5 — Réservation sécurisée et concurrence

Vérifier que plusieurs demandes simultanées ne peuvent pas réserver le même créneau incompatible.

Préserver ou introduire selon les besoins :

- L'idempotence.
- La protection contre les collisions.
- La revalidation transactionnelle.
- La gestion des propositions devenues obsolètes.
- Les mécanismes de reprise.
- La traçabilité des modifications.

Ne jamais considérer une recommandation IA comme une réservation effective.

### Phase 6 — Simulation complète

Étendre le bac à sable pour simuler le fonctionnement d'une chaîne éditoriale.

Scénarios à couvrir :

- Convoyeur vide.
- Arrivée simultanée de plusieurs prestations.
- Cadence de six minutes.
- Bulletin de nouvelles réservé à 18 h.
- Convoyeur saturé.
- Prestations collectives et individuelles.
- Plusieurs destinations actives.
- Commanditaire ayant subi plusieurs reports.
- Indisponibilité du modèle IA.
- Indisponibilité d'un moteur de publication.
- Échec de diffusion.
- Redémarrage du système.

La simulation doit rester isolée des comptes et des destinations de production.

### Phase 7 — Évolution UI/UX

Faire évoluer progressivement l'interface du Calendrier AI vers une représentation visuelle des convoyeurs.

L'administrateur doit pouvoir comprendre :

- Ce qui circule actuellement dans chaque convoyeur.
- Les prestations en attente.
- Les créneaux réservés.
- Les événements planifiés.
- Les prochaines disponibilités.
- Les anomalies nécessitant une intervention.
- Les décisions proposées par l'IA.

Privilégier une chronologie horizontale ou une représentation séquentielle, avec des cartes de prestations interactives.

Éviter les tableaux surchargés et les duplications.

Respecter les principes d'accessibilité cognitive déjà établis dans OpenG7 Funding.

### Phase 8 — Évaluation du modèle IA

Mesurer la valeur réelle du Calendrier AI en le comparant à l'ordonnanceur déterministe.

Évaluer notamment :

- Le délai moyen avant diffusion.
- Le temps d'attente maximal.
- Le nombre de reports.
- Le respect des échéances.
- Le respect des contraintes.
- L'équité entre commanditaires.
- Le taux de recommandations valides.
- La stabilité des recommandations.
- La latence.
- La consommation de ressources IA.

Ne pas supposer que le recours à un modèle IA améliore systématiquement le résultat.

Conserver les mécanismes déterministes pour les décisions simples.

Prévoir une future intégration de ces évaluations dans `openg7-ai-evals`.

### Phase 9 — Activation progressive

Une fois les étapes précédentes validées :

- Activer le nouveau fonctionnement derrière un mécanisme de configuration ou un feature flag approprié.
- Observer le comportement en simulation.
- Activer progressivement les convoyeurs.
- Vérifier leurs indicateurs opérationnels.
- Préserver une possibilité de retour au fonctionnement précédent.
- Documenter les procédures d'exploitation.

Aucune publication réelle ne doit être déclenchée dans le cadre des tests sans autorisation explicite.

## 10. Principes techniques

Respecter l'architecture existante du repository.

Pour les interfaces Angular :

- Composants standalone.
- Architecture signal-first.
- TypeScript strict.
- `signal()` pour les états locaux.
- `computed()` pour les états dérivés.
- NgRx uniquement lorsque nécessaire.
- Tailwind CSS 4.
- Internationalisation avec ngx-translate.
- Accessibilité et navigation au clavier.

L'état opérationnel des convoyeurs doit demeurer sous l'autorité du backend. Les signals Angular servent à représenter et piloter localement l'interface, et non à remplacer les garanties transactionnelles du serveur.

Réutiliser les mécanismes existants avant d'introduire de nouvelles abstractions.

Ne pas introduire de nouvelle source de vérité concurrente.

## 11. Méthode de travail attendue

Procéder étape par étape.

Pour chaque phase :

1. Examiner l'existant.
2. Présenter les modifications nécessaires.
3. Identifier les fichiers concernés avec leurs chemins relatifs.
4. Identifier les risques et dépendances.
5. Réaliser une modification limitée et cohérente.
6. Exécuter les tests pertinents.
7. Présenter les résultats.
8. Documenter les décisions architecturales.
9. Identifier les étapes restantes.

Privilégier les incréments de développement réversibles.

Ne pas implémenter toutes les phases simultanément.

Ne pas modifier silencieusement les règles métier.

Si une décision architecturale importante demeure ambiguë, présenter les possibilités et leurs conséquences avant de poursuivre.

## 12. Première mission

Commence uniquement par la phase 0.

Produis :

- Une synthèse de ta compréhension de la vision.
- Une cartographie du fonctionnement actuel.
- Les composants et services réutilisables.
- Les écarts entre l'architecture actuelle et la cible.
- Les risques de migration.
- Un plan de développement incrémental adapté au code réellement présent.

Après cette analyse, propose le premier incrément de développement à valider.

**Principe directeur : le Calendrier AI devient l'intelligence d'orchestration de la chaîne éditoriale, tandis que les convoyeurs assurent un flux continu, contrôlé, équitable et traçable.**

---

## La transformation architecturale en un coup d'œil

```mermaid
flowchart TD
  A[Contributions et commandites] --> B[Preflight et atelier éditorial]
  B --> C[Flux continu — File d'attente]
  B --> D[Flux planifié — Rendez-vous éditoriaux]
  C --> E[Calendrier AI — Ordonnancement et optimisation]
  D --> E
  E --> F[Réservation et autorisation]
  F --> G[Convoyeur de diffusion Facebook]
  F --> H[Convoyeur de diffusion LinkedIn]
  G --> I[Preuves de réalisation et audit]
  H --> I
```

Les dix phases commencent volontairement par un audit. Les noms des entités et leur découpage définitif devront être déterminés à partir du repository, qui n'a pas été inspecté ici.

**Recommandation principale : construire le convoyeur avant de perfectionner son intelligence.** Nous disposerons ainsi d'un système fonctionnel, mesurable et fiable, dont l'IA pourra progressivement améliorer les performances.
