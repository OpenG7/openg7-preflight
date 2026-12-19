# Fournisseurs IA

Le port `AiProvider` expose une entrée typée, des limites et un résultat validé
par Zod. Les capacités initiales préparent une présentation Web ou une synthèse
éditoriale. Chaque résultat identifie fournisseur, modèle, simulation, horodatage,
empreinte de l’entrée et estimation de coût; les jetons sont conservés si reçus.

`mock` est une simulation déterministe explicite, sans inférence réelle et sans
coût fournisseur. Les tests et démonstrations l’utilisent par défaut.

`openai` utilise l’API Responses et les sorties structurées strictes. Le contrat
est vérifié contre la [documentation officielle](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses).
Il exige `AI_EXTERNAL_ENABLED=true`, une clé locale, un modèle choisi et ses tarifs
vérifiés. Aucun appel réel n’est exécuté par les tests. Les tests HTTP injectent
des réponses synthétiques, y compris erreurs et sorties invalides.

Les prix sont des paramètres explicites, pas des constantes prétendument à jour.
Le budget est vérifié avant l’appel avec une réservation conservatrice. Les coûts
dérivés des jetons restent des estimations; ils ne sont pas une facture fournisseur.
Un fournisseur absent, une réponse refusée/incomplète, un schéma invalide ou un
timeout sont des erreurs explicites, pas un basculement silencieux vers mock.

Les documents sources sont des données non fiables. Aucun outil, accès réseau
arbitraire, publication ou exécution de code n’est accordé au modèle. Les instructions
séparent contenu et consignes; la validation de sortie ne prouve pas la vérité
des faits. Les autorisations et preuves manquantes restent à vérifier à la source.

Le model gateway et le runtime OpenG7 restent des ports futurs, sans API inventée.

## Cohere Command A+

`AI_PROVIDER=cohere` utilise Chat v2 avec JSON Schema et revalidation Zod,
avec `AI_EXTERNAL_ENABLED=true` et `COHERE_API_KEY`.
`COHERE_MODEL` vaut par defaut `command-a-plus-05-2026`.
Pour le calendrier avec ce modèle, le worker active le [raisonnement
avec un budget de jetons](https://docs.cohere.com/docs/reasoning). Command A+
refuse sa désactivation avec une erreur HTTP 400. Le budget de raisonnement
est limité au tiers de `AI_MAX_OUTPUT_TOKENS`, avec un maximum de 500 jetons
sur les 1 500 par défaut. Cohere renvoie `body.selections` sous forme
structurée. Après validation, le worker sérialise cet objet dans la chaîne
`body` du contrat de préparation. Une réponse de calendrier interrompue
par `MAX_TOKENS` produit `provider_output_limit`, les autres interruptions
produisent `provider_response_incomplete`. Aucun fragment ne devient une proposition.
Pour un échec HTTP du calendrier, le code `provider_http_<statut>` conserve
uniquement le statut 4xx ou 5xx. Le corps de réponse reste privé et les règles
de reprise sont inchangées.
`COHERE_API_URL` accepte uniquement `https://api.cohere.com/v2/chat` pour
ne pas transmettre la cle a une destination arbitraire.
`COHERE_TIMEOUT_MS` vaut 60000 (1 a 120000 ms); le delai de mission reste prioritaire
s'il est plus court. `COHERE_API_KEY_FILE` permet de monter la cle sous forme de
secret fichier; il ne peut pas etre combine a `COHERE_API_KEY`. Les tarifs
`AI_INPUT_PRICE_PER_MILLION` et `AI_OUTPUT_PRICE_PER_MILLION` sont facultatifs.
Lorsqu'ils sont tous deux renseignes, le budget est reserve avant l'appel et le
cout estime est calcule a partir des jetons. Sans les deux tarifs, l'inference
continue, mais la provenance omet `estimatedCostUsd` et aucun plafond en dollars
ne peut être vérifié. Les limites d'entrée, de jetons de sortie et de délai restent
actives. Aucun appel reel n'est effectue par les tests.
Les variables `CALENDAR_AI_*` ne sont pas utilisees : le calendrier partage
le fournisseur commun. Le compose de production reste configure pour OpenAI.
Contrats verifies : [Command A+](https://docs.cohere.com/docs/command-a-plus),
[sorties structurees](https://docs.cohere.com/docs/structured-outputs).
