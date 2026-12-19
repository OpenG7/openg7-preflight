# Contrats versionnés

Source de vérité : [packages/contracts](../packages/contracts/src/index.ts).
Le protocole de réparation isolée est défini dans
[repair.ts](../packages/contracts/src/repair.ts). Il possède un dossier, un plan
borné et des reçus distincts des missions de préparation éditoriale.
Enveloppes strictes `schemaVersion: "1.0"`; versions inconnues et champs inattendus
sont refusés. Les versions source sont des entiers positifs.

```json
{
  "schemaVersion": "1.0",
  "eventId": "synthetic-activation-1",
  "tenantId": "openg7-demo",
  "source": {
    "application": "funding-platform",
    "subjectType": "sponsorship",
    "subjectId": "synthetic-engagement-1",
    "version": 1
  },
  "workflow": { "type": "sponsorship-preparation-v1", "version": "1.0" },
  "priority": "normal",
  "constraints": { "humanApprovalRequired": true, "maxCostUsd": 0.5 },
  "input": {
    "title": "Atelier synthétique",
    "description": "Présentation à préparer",
    "benefits": ["Brouillon de présentation Web"]
  }
}
```

`missionId` est optionnel; Preflight en génère un si absent. `eventId` déduplique
les livraisons; la clé source/version/workflow évite aussi de refaire une même
préparation. Une clé réutilisée avec un contenu différent est un conflit.
`input` contient uniquement le matériel nécessaire à la préparation.

Social utilise `application: "openg7-social"`, le workflow
`editorial-brief-preparation-v1`, version `1.0`, et `input.topic`.

Les limites par défaut sont 0,50 USD, 30 secondes et 3 tentatives. Les enveloppes
refusent les budgets supérieurs à 100 USD, les délais supérieurs à 120 secondes
et plus de 5 tentatives. Ces plafonds techniques ne remplacent pas une politique
tenant de production. `humanApprovalRequired` reste toujours vrai.

Les événements initiaux sont `mission.submitted` et `source.updated` avec identifiant
unique et version de schéma. Les résultats possèdent une provenance et un schéma
de sortie strict; une réponse IA invalide ne devient pas un résultat de brouillon.

Dans les résultats et propositions persistés, `provenance.inputHash` est le
SHA-256 UTF-8 de `JSON.stringify(mission.input)`, tel que renvoyé par l’API.
Le worker calcule cette empreinte sur l’entrée persistée complète, même lorsque
le fournisseur reçoit un sous-ensemble minimisé. L’empreinte ne contient pas
les données source et ne justifie pas leur transmission au fournisseur.
Elle se distingue du hash canonique interne utilisé pour l’idempotence.

## Proposition éditoriale de commandite

Le workflow `sponsorship-preparation-v1` accepte un `input.editorialContext`
optionnel, strict et versionné `1.0`. Le contrat propriétaire se trouve dans
[editorial.ts](../packages/contracts/src/editorial.ts); les missions v1 sans ce
contexte et le workflow Social restent compatibles.

Le contexte identifie l’engagement, sa version, l’empreinte SHA-256 du snapshot,
le consentement et le nom public autorisé, les faits source nécessaires, les
informations manquantes et les obligations exactes Web/Facebook/LinkedIn. Un nom public
sans consentement est refusé. Les coordonnées administratives privées inutiles
ne font pas partie du matériau envoyé au fournisseur. Une absence de consentement
ou d’identité produit une préparation partielle, sans texte public nominatif.

La proposition peut inclure `editorialPreparation`, avec un contenu `common` et
des `variants` par obligation et destination. Son état est `partial` ou
`ready_for_review`; `publicationAuthorized` reste toujours `false`. Les adaptations
sont déterministes à partir du même brouillon validé, sans appel IA supplémentaire.
La provenance fournisseur/modèle/simulation reste celle du résultat référencé.

Web accepte uniquement le format individuel; Facebook et LinkedIn acceptent les
formats individuel et collectif. Le corps Web est limité à 20 000 caractères,
celui des variantes Facebook et LinkedIn à 2 500. Les médias nécessitent des
droits explicites par destination, y compris pour LinkedIn. Cette extension
additive du contrat 1.0 nécessite de reconstruire l’API et le worker Preflight
avant de préparer les obligations LinkedIn envoyées par Funding.

Les versions internes du contenu commun et des déclinaisons commencent à 1 dans
chaque proposition. Elles ne remplacent ni la révision source monotone, ni la
version d’engagement, ni les versions des brouillons, approbations et publications
Funding. L’import et l’adoption humaine doivent revalider ces références et
préserver les modifications manuelles. Les médias restent sans sélection tant
que leurs droits n’ont pas été qualifiés pour chaque destination.

L’enveloppe mission.submitted contient `schemaVersion`, `eventId`, `type` et
`mission` (le contrat complet ci-dessus). Exemple de notification d’obsolescence :

```json
{
  "schemaVersion": "1.0",
  "eventId": "synthetic-source-update-2",
  "type": "source.updated",
  "tenantId": "openg7-demo",
  "source": {
    "application": "funding-platform",
    "subjectType": "sponsorship",
    "subjectId": "synthetic-engagement-1",
    "version": 2
  }
}
```

## Calendar preparation

Funding uses `publication-calendar-preparation-v1` (1.0), capability
`publication-calendar`, after its editorial preparation is ready for review.
`input.calendarContext` contains up to 20 opaque obligation IDs, each with 1?4
permitted UTC options (opaque ID, feedId, timezone). The public schemas live in
`packages/contracts/src/calendar.ts`. No personal contacts or payment data are
needed. The existing draft envelope carries a JSON `body` with `selections`
(itemId, optionId, reason); one permitted option must be chosen per item.
An item can include `cadence` with `intervalMinutes` (1–1440), an immutable
UTC `notBefore` and a nullable UTC `lastPublishedAt` for that destination.
The engine restricts the provider to the earliest option at or after both
the lower bound and the last publication plus the interval. Only the selected
option and item ID reach the provider. Retries use the original snapshot.
Items without a cadence retain the scheduled choices. The engine rejects
unknown, missing, duplicated or substituted choices.
Funding revalidates identifiers, availability and current source revisions.
This result creates no reservation, approval or external publication. Mock results
remain explicitly simulated. Live inference uses the existing opt-in, tenant
budget, bounded attempts and provider timeout; calendar is a separate budgeted
mission rather than a business decision.

## Qualité et satisfaction humaines

Le contrat propriétaire est `packages/contracts/src/quality.ts`, version `1.0`.
Un opérateur ou administrateur peut évaluer une proposition courante, préparée,
dont la mission est `review_ready` ou `completed`. Le serveur vérifie tenant,
applications autorisées, versions de proposition/source et brouillon non obsolète.
Il enregistre cinq notes entières de 1 à 5 : exactitude, pertinence, rédaction,
utilité et satisfaction. Le niveau de retouches est `as_is`, `minor_edits`,
`major_rewrite` ou `unusable`. Les problèmes sont des catégories bornées; le
commentaire facultatif est limité à 2 000 caractères, sans donnée privée inutile.

Une réponse définitive par personne et version est conservée sans écrasement.
`requestId` est un UUID fourni par le client; un même envoi rejoué par la même
personne retourne la réponse existante, même après obsolescence. Un contenu
différent pour ce même identifiant est un conflit. L’auteur vient de l’identité
serveur; une identité technique seule ne peut pas noter. La lecture individuelle
retourne uniquement la réponse de la personne connectée pour la version courante. Les écritures
et lectures sont auditées, sans commentaire dans les journaux ou traces d’accès.

Le rapport filtre les dates d’évaluation (`since` inclus, `until` exclu),
l’application et le modèle exact. Sans dates, il couvre les 30 derniers jours;
la période est limitée à 366 jours. Les groupes séparent application, workflow,
fournisseur, modèle et simulation. Les notes et problèmes sont calculés par
réponse; le rapport expose aussi le nombre de propositions distinctes. Le taux
d’utilisation avec peu de retouches est `(as_is + minor_edits) / réponses`.
Les propositions devenues obsolètes restent dans l’historique avec un compteur
explicite. L’absence de réponse ne vaut jamais une note nulle.

Le délai mesure la réception jusqu’à la création de la proposition. Délai et
coût estimé du brouillon sont comptés une fois par proposition évaluée, même si
plusieurs personnes la notent. Les coûts restent des estimations et peuvent
être nuls en raison des tarifs configurés. Ce rapport ne mesure ni les dossiers
sans évaluation, ni le temps humain économisé, ni la facturation réelle.

La migration additive `004_quality_evaluations.sql` est requise avant le
redémarrage de l’API. La console propose « Lire et évaluer le contenu » dans
« Propositions & lots », puis le rapport « Qualité & satisfaction ».
Cette appréciation ne change aucun état métier ni aucune autorisation de
publication. Aucun retour de satisfaction depuis Funding n’est raccordé.
