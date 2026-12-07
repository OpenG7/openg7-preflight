# Connecter une application

## Réparations de code sous autorisation humaine

Le pilote Funding utilise `POST /api/repair-cases` avec le protocole `1.0`, une
révision Git exacte, un module et des codes techniques limités. Il ne transmet
ni secret, ni donnée de contribution. Les hypothèses produisent un plan à
autoriser, pas une cause déclarée certaine. Une observation répétée du même
incident retrouve le même dossier. Le registre persistant utilise la migration
additive [003](../migrations/003_repair_cases.sql), qui n’est pas appliquée par
la consultation de la console.

`PREFLIGHT_REPAIR_ENABLED=false` est le défaut. Pour préparer l’usage, configurer
un sujet technique dédié dans `PREFLIGHT_REPAIR_RUNNER_SUBJECT`; il doit porter
exclusivement `service_integration` et les droits du tenant/application concernés.
Le client technique Funding peut signaler un incident, mais ne peut pas autoriser
son exécution. Un administrateur humain Preflight relit le plan et confirme sa
version et son empreinte dans **Réparations** (`#repairs`).

L’identifiant du runner peut être préparé automatiquement depuis le compte
Keycloak déjà provisionné, avec la commande suivante dans le dépôt Preflight :

```sh
npm run repair:identity:prepare -- --config <shared-realm-prive.json> --admin-token-file <jeton-admin-prive> --runner-client-id <client-dedie>
```

Le JSON reprend le contrat de `identity:realm` : `issuer`, `consoleClientId`,
`audience`, `redirectUri`, `tenantId`, `applications` et `fundingService`
(`clientId`, `secretFile`). Le client Funding doit être déclaré pour vérifier
que le runner est distinct; son fichier secret n’est jamais lu par cette commande.
Le fichier de configuration et celui du jeton doivent être réguliers et protégés
(permissions Unix `0600`, ACL privée sous Windows). Utiliser un jeton
d’administration court avec les seuls accès de lecture Keycloak nécessaires.
Seuls des GET HTTPS sont effectués : compte actif, client dédié, mappers publics,
tenant/application, absence de scopes additionnels et rôle effectif unique
`service_integration` pour l’API. Les clients doivent respecter le profil géré
OpenG7 déjà utilisé par `identity:realm`; aucun compte ni droit n’est créé ou corrigé.
Un compte manquant exige un provisionnement distinct, puis une nouvelle lecture.

La commande génère `.env.repair-runner.local`, ignoré par Git, contenant uniquement
`PREFLIGHT_REPAIR_RUNNER_SUBJECT`. Relancer est sans effet si l’identité est identique;
un autre identifiant exige une revue et le retrait explicite de l’ancien fichier.
Une configuration manuelle n’est pas écrasée. Ajouter `--check` à la commande
pour vérifier sans écrire. Ajouter `--env-file .env.repair-runner.local` après
les autres fichiers d’environnement de la commande Compose Preflight choisie.
Le fichier ne prend effet qu’à une recréation ultérieure autorisée de l’API.
Il n’active pas le pilote, ne lance pas le runner et ne contient aucun jeton.

Les routes `/repair-cases/:id/commands`, `/run`, `/result` et `/receipts/:requestId`
séparent décision humaine, prise en charge technique, preuves et réconciliation.
`/progress` conserve les étapes de copie, les diffs intermédiaires et les tests,
avec version et reçu, avant le résultat final. Une interruption ne les efface pas;
ils restent historiques et ne deviennent pas une correction acceptée.
Les mutations sont versionnées, idempotentes et auditées dans la même transaction.
L’autorisation expire après quinze minutes; une seule exécution possède le bail.
Les réservations de coût et le nombre d’appels sont persistés avant l’inférence,
sans recrédit automatique après une réponse perdue. Le plafond est de deux
tentatives, deux appels IA et un USD estimé par dossier selon les tarifs configurés;
ces prix doivent être qualifiés pour le modèle choisi et ne sont pas une facture.
Un arrêt en cours exige l’accusé de l’exécuteur avant d’être affiché comme confirmé.

L’exécuteur [repair-runner.ts](../scripts/repair-runner.ts) se lance séparément,
jamais dans l’API ou le worker éditorial : `npm run build:server`, puis
`npm run repair:runner -- --config <fichier-prive.json> --watch`. Sans `--watch`,
il traite au plus un dossier autorisé. Le fichier privé contient `apiUrl` HTTPS,
`accessTokenFile` (jeton court du sujet dédié), `journalDirectory` hors du dépôt,
`repositoryRoot`, `image` sous forme `sha256:…`, `model`, `apiKeyFile`,
`inputPriceMicroUsdPerMillion` et `outputPriceMicroUsdPerMillion`. Aucune valeur
secrète n’est placée dans ce fichier ou dans les dossiers. Le runner relit les
fichiers de credentials protégés et ne les copie pas dans le bac de tests.

L’image de tests est construite séparément depuis une révision propre de Funding
avec `infrastructure/repair/Dockerfile` et `--build-arg SOURCE_REVISION=<sha>`.
Son digest revu et son label de révision doivent correspondre au plan. Le runner
refuse un dépôt avec changements suivis ou une révision différente; il copie
uniquement les fichiers de code suivis, sans `.git`, `.env` ni fichiers ignorés.
Seul le contexte borné du catalogue est envoyé au modèle, sans outil shell.
Les changements sont appliqués à une copie temporaire et limités aux chemins
du plan. Les tests tournent sans réseau ni socket Docker, sur source montée en
lecture seule, avec un CPU, 2 Gio de mémoire, PID/temps bornés et stockage temporaire borné.
Le parent de confiance exécute compilation, tests existants puis tests ajoutés;
les processus de test utilisent UID 1000. Les preuves sont authentifiées avec
une clé éphémère conservée uniquement par ce parent, distinct des tests.

Le runner mesure d’abord les tests existants avant tout appel au modèle, puis
propose au plus deux corrections et préserve les réservations en cas
d’échec. Aucun commit, push, PR, fusion, migration, redémarrage, modification de
secret ou déploiement n’est exécuté. Le résultat privé contient diff, fichiers,
tests, explication, modèle et digest de l’image, avec provenance simulée/réelle.
Les étapes intermédiaires conservent aussi leur explication et leurs preuves.
Accepter sa revue clôt le dossier sans appliquer
le code. Une modification du dépôt source avant la remise invalide la proposition.
Après réponse perdue, le journal local conserve la requête de résultat; utiliser
`--reconcile <caseId>` pour rechercher le reçu, sans relancer le modèle ou les tests.
Un bail expiré ou un arrêt non confirmé ne doit jamais provoquer une nouvelle
exécution automatique. L’interruption des appels/test en cours est coopérative;
le runner vérifie l’arrêt du conteneur avant de confirmer son propre arrêt.

Validation : `npm test` inclut contrats, transitions, budgets, refus HTTP et runner
simulé. `npm run test:repair:ui` utilise le Web compilé et des API interceptées;
il ne démarre ni API métier ni worker. `npm run test:repair:integration` utilise
une base PostgreSQL Docker fraîche via le harness de Funding (`OPENG7_FUNDING_ROOT`
optionnel), des JWT signés locaux, le vrai client Funding et un exécuteur simulé.
Les migrations de cette recette ne touchent que cette base jetable.
`npm run test:repair:sandbox` construit une image sur un dépôt Git synthétique,
exécute réellement compilation et tests dans Docker sans réseau, vérifie le diff
applicable et refuse une fausse preuve émise par un test. Cette recette utilise
un correctif déterministe et aucun appel IA. Elle ne qualifie ni une inférence
payante, ni les identités et images de l’environnement à mettre en service;
ces vérifications restent des étapes explicites.

## Raccordements de préparation

1. Convenir d’un contrat de mission v1 et de la correspondance objet/version source.
   Les entrées Funding/Social initiales sont synthétiques, pas leurs API existantes.
2. Provisionner une identité de service avec un tenant et les seules applications
   permises. Configurer AUTH_MODE=jwt, OIDC_ISSUER, OIDC_AUDIENCE et OIDC_JWKS_URL.
3. Envoyer les missions ou événements via [l’API](api.md), avec un identifiant
   d’événement stable. Réconcilier un timeout avant de renvoyer; un renvoi identique
   est accepté, un contenu différent sous la même clé est un conflit.
4. Notifier source.updated pour invalider les anciennes versions. Fournir les
   données nécessaires à une nouvelle mission ou aux informations manquantes.
5. Consulter les propositions ou exporter un lot versionné. La source revalide
   permission, version, statut, concurrence et consentements avant toute décision.
   Notifier ensuite /source-decision avec version et identifiant d’événement;
   cette notification n’exécute pas la décision.

Claims JWT signés requis (exemple synthétique, pas un jeton utilisable) :

```json
{
  "iss": "https://identity.example.invalid/realms/example",
  "aud": "preflight-api",
  "sub": "source-service-example",
  "iat": 1793660000,
  "exp": 1793660300,
  "tenant_id": "example-tenant",
  "applications": ["funding-platform"],
  "realm_access": { "roles": ["service_integration"] }
}
```

RS256 et ES256 sont acceptés. Les claims tenant_id et applications nécessitent
des mappers contrôlés dans l’identité réelle. Aucun en-tête client ne remplace
ces permissions signées. En production, les jetons humains doivent aussi contenir
`amr: ["pwd", "mfa"]` (au minimum la valeur `mfa` attestée par le fournisseur).
Un jeton valide sans cette preuve reçoit `403 mfa_required`. Hors production,
`OIDC_REQUIRE_MFA=true` active le même contrôle. Seul un jeton dont tous les rôles
Preflight reconnus sont `service_integration` est exempté; ajouter un rôle humain
réactive l’exigence MFA. Aucune valeur ACR arbitraire ne remplace cette preuve.
Pour le profil local explicitement sans MFA, `OIDC_REQUIRE_PASSWORD=true`
exige `amr` contenant `pwd` dans les jetons humains (`403 password_required`
sinon). Cette exigence additionnelle ne désactive jamais le MFA de production;
une valeur `OIDC_REQUIRE_MFA=false` reste refusée en production.
Le parcours console PKCE et le realm local Funding sont vérifiés; le realm
Keycloak de production et les webhooks signés restent à qualifier. Configurer ensemble
OIDC_BROWSER_CLIENT_ID et OIDC_BROWSER_REDIRECT_URI avec un client public, S256
et une URI/origine exactes. Le point public /api/auth/config ne retourne que ces
paramètres publics. Les jetons restent en mémoire, jusqu’au rechargement ou à
la déconnexion locale; les sessions de l’issuer ne sont pas révoquées par celle-ci.

Pour partager le realm `openg7` et les comptes Funding avec des clients et droits
distincts, suivre le [guide SSO du realm partagé](shared-realm-sso.md). Les rôles
Funding restent gérés dans Funding et ne deviennent pas des droits Preflight.

La production exige HTTPS pour issuer/JWKS et sslmode=verify-full pour PostgreSQL,
avec des identifiants non démonstratifs. Pour un transport sortant, implémenter
SourceApplicationAdapter avec idempotence, destinataire autorisé, signature,
audit et reprise. Aucune remise sortante automatique n’est activée dans la v0.1.

Sources inspectées : [inventaire](architecture/ecosystem-integration.md).

## Raccordement de Funding Platform

Le raccordement de l’Atelier utilise le client HTTP v1 de Funding et un registre
transactionnel des changements source. Le relais backend conserve une mission
stable, observe ses résultats et importe une proposition privée après revalidation.
L’adoption humaine alimente les brouillons Funding existants, sans approbation
ni publication. Son contrat et ses conditions d’activation sont décrits dans
`docs/technical/publication-workshop.md` du checkout Funding.

L’inspection du 8 novembre 2026 a constaté que les anciens bilans décrivaient un
connecteur absent du checkout Funding disponible; ce raccordement remplace ces
références. L’activation reste explicite et désactivée par défaut. Les identités,
les connexions de production et une inférence IA réelle restent à qualifier.

Le parcours utilise les contrats API v1. Les notifications de décision à la fin
restent à brancher aux actions métier Funding; aucune route Funding n’est inventée.

```mermaid
sequenceDiagram
  participant F as Funding Platform
  participant P as API Preflight
  participant W as Worker Preflight
  participant H as Personne autorisée
  Note over F,P: Activation explicite; identité réelle à qualifier
  F->>F: Valider le changement métier et conserver sa livraison
  F->>P: POST /api/events : mission.submitted
  P-->>F: 202 + missionId, ou doublon 200
  W->>W: Préparer, contrôler et persister les résultats
  F->>P: Consulter mission, résultats et propositions
  P-->>F: Brouillon, provenance, version et conditions de revue
  H->>F: Examiner la proposition ou le lot préparé
  F->>F: Vérifier droits, version et règles; prendre la décision
  opt Notification ultérieure à raccorder aux décisions Funding
    F->>P: POST /api/missions/:id/source-decision
    P-->>F: Suivi opérationnel clôturé
  end
```

### Échanges disponibles côté Preflight

| Étape | Port Preflight existant | Travail côté raccordement |
| --- | --- | --- |
| Authentifier Funding | JWT vérifié, rôle service_integration, tenant et applications | Client credentials livré; provisionner l’identité réelle et ses claims limités à funding-platform |
| Confier une préparation | POST /api/events avec mission.submitted, ou POST /api/missions | Outbox transactionnelle et relais livrés; activation désactivée par défaut |
| Préparer le brouillon | sponsorship-preparation-v1, version1.0 | editorialContext optionnel, contenu commun et déclinaisons Web/Facebook; anciennes entrées v1 compatibles |
| Consulter la préparation | GET /api/missions/:id et GET /api/proposals?application=funding-platform&status=prepared | Retour privé contrôlé puis adoption humaine dans les brouillons Funding |
| Préparer une revue collective | API review-batches, exclusion et export versionnés | Réutiliser la sélection dans Funding avec contrôle de chaque dossier et des droits de l’appelant |
| Invalider un ancien travail | POST /api/events avec source.updated | Changements pertinents capturés transactionnellement puis réconciliés; anciennes propositions conservées comme obsolètes |
| Fournir une information manquante | POST /api/missions/:id/input | Compléter une mission en attente; toute évolution du snapshot source doit aussi respecter son versionnement |
| Notifier une décision déjà prise | POST /api/missions/:id/source-decision | Envoyer sourceVersion, decision et eventId après validation et exécution autorisées dans Funding |
| Annuler depuis la source | POST /api/missions/:id/cancel | Client livré; sourceVersion et eventId obligatoires pour le rôle service, branchement métier encore à définir |

Le jeton technique reste dans le backend Funding. Preflight limite chaque accès
au tenant et aux applications du jeton; les deux systèmes gardent leurs propres
bases et responsabilités, même s’ils sont hébergés sur un seul VPS.

### Version source et snapshot

L’activation des engagements est vérifiée côté serveur dans sa transaction métier.
La migration additive de l’Atelier conserve les changements pertinents dans cette
transaction. Le relais prépare puis envoie les missions après commit; l’ouverture
de l’onglet ne crée pas de mission. Les reprises conservent les identifiants et le
contenu immuable de l’envoi.

Funding conserve sa préparation administrative et son examen par prestation.
L’import de proposition reste privé. L’adoption vérifie la source courante et les
brouillons manuels; la revue, l’autorisation et l’exécution restent des opérations
Funding distinctes, soumises à leurs contrôles existants.

L’inspection de Funding montre des versions numériques d’engagement, mais aussi
des empreintes et horodatages textuels pour certaines préparations/publications.
Preflight exige source.version entier positif et croissant pour l’objet analysé.
Le connecteur utilise subjectType=sponsorship-commitment, l’identifiant de
l’engagement et une révision monotone propre à son snapshot observé. L’empreinte
sourceSnapshotDigest lie le contenu envoyé aux faits relus lors de l’import.
Cette révision n’est ni le digest d’approbation ni une version de publication.

Une modification de la source peut rendre une proposition obsolète après sa
consultation ou son export. Funding doit donc revalider son snapshot courant au
moment de la décision, même si Preflight affichait review_ready auparavant.

### Fiabilité et autorité

Funding conserve l’intention d’envoi dans la transaction du changement métier,
puis effectue les appels réseau après commit avec reprises et clés stables.
L’outbox interne de Preflight fiabilise ses propres tâches; elle ne garantit pas
qu’un changement Funding a effectivement été transmis. En cas de timeout, le
connecteur pourra renvoyer la même mission avec le même eventId : une réception
identique retourne le même missionId, un contenu différent provoque un conflit.

Le relais Funding consulte les missions et importe les propositions après
revalidation des données courantes. Aucun webhook sortant ni implémentation de
deliverProposal ne pousse les résultats depuis Preflight. Une telle extension
devra définir ses signatures et garanties avec l’application propriétaire.

La proposition rassemble les contrôles et le brouillon, pas une autorisation de
publier. Funding conserve ses vérifications d’éligibilité, droits, consentements,
concurrence et publication. source-decision enregistre une décision déjà prise
par la source; cette route n’approuve ni ne publie à sa place.

Le [suivi des travaux restants](architecture/operational-readiness.md#raccorder-funding-platform)
fixe les livraisons et critères de recette du raccordement.
