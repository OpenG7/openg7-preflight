import { Component, DestroyRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ApiService } from '../../core/api.service';
import type { RepairCase, RepairCommand } from '../../../../../../packages/contracts/src/repair';

@Component({
  selector: 'app-repairs', standalone: true, imports: [FormsModule, DatePipe],
  template: `
    <section class="page-heading"><div><div class="eyebrow">DÉVELOPPEMENT SOUS CONTRÔLE HUMAIN</div><h1>Réparations préparées.</h1><p>L’agent prépare une correction isolée. Vous autorisez le travail et examinez les preuves. Accepter une revue n’intègre ni ne déploie le code.</p></div></section>
    @if (error()) { <p class="alert error" role="alert">{{error()}}</p> }
    <button type="button" class="button secondary" [disabled]="busy()" (click)="load()">Actualiser les dossiers</button>
    @if (enabled() && api.canOperate()) {
      <details><summary>Signaler un problème si Funding ne peut pas le transmettre</summary>
        <form (ngSubmit)="observe()">
          <label>Module <select name="module" [(ngModel)]="module"><option value="configuration">Configuration</option><option value="connection">Connexion</option><option value="relay">Relais</option><option value="database">Base de données</option></select></label>
          <label>Révision Git du code à examiner <input name="revision" [(ngModel)]="sourceRevision" maxlength="40" pattern="[a-f0-9]{40}" required></label>
          <p>Ce signalement prépare une hypothèse à vérifier. Il n’autorise pas l’exécution d’un agent.</p>
          <button class="button" type="submit" [disabled]="busy() || !!uncertain()">Préparer le plan</button>
        </form>
      </details>
    }
    @if (!enabled()) { <p role="status">Le pilotage des réparations n’est pas activé sur ce serveur. Aucun agent n’est lancé.</p> }
    @if (uncertain() && !selected()) { <p role="status">Le résultat du signalement reste inconnu.</p><button class="button" type="button" [disabled]="busy()" (click)="reconcile()">Vérifier le résultat</button> }
    <div class="repair-layout">
      <nav aria-label="Dossiers de réparation">
        @for (item of cases(); track item.id) {
          <button type="button" class="repair-case" data-og7="repair-case" [attr.aria-pressed]="selected()?.id === item.id" (click)="choose(item)">{{item.module}} — {{stateLabel(item)}}</button>
        } @empty { <p>Aucun problème transmis dans votre périmètre.</p> }
      </nav>
      @if (selected(); as item) {
        <article class="panel" data-og7="repair-detail">
          <h2>{{item.module}} — {{stateLabel(item)}}</h2>
          <p>Observations à confirmer : {{item.codes.join(', ')}}. Elles ne prouvent pas encore la cause.</p>
          <p>Révision du code : <code>{{item.sourceRevision}}</code></p>
          <h3>Travail proposé</h3>
          <p>Dépôt : {{item.plan.repository}}. Tests : {{item.plan.testSet}}. Maximum : {{item.plan.maxMinutes}} minutes, {{item.plan.maxAgentCalls}} appels IA et {{item.plan.maxAttempts}} tentatives.</p>
          <p>Bac de tests : {{item.plan.maxMemoryMiB}} Mio de mémoire et {{item.plan.maxCpu}} CPU, sans réseau.</p>
          <p>Budget estimé maximal : {{item.plan.maxCostMicroUsd / 1000000}} USD selon les tarifs configurés. Réservé : {{item.reservedCostMicroUsd / 1000000}} USD.</p>
          <h4>Seuls ces fichiers pourront être modifiés</h4><ul>@for (path of item.plan.writableFiles; track path) { <li><code>{{path}}</code></li> }</ul>
          <p>Aucun secret, migration, redémarrage, accès réseau des tests, fusion ou déploiement n’est autorisé.</p>
          <p>Le contexte de code autorisé et les sorties de tests seront transmis à OpenAI pour préparer la correction. Aucun secret n’est transmis; le modèle et l’image de tests préconfigurés seront consignés avec le résultat.</p>
          @if (item.authorization) { <p>Autorisé jusqu’au {{item.authorization.expiresAt | date:'dd/MM/yyyy HH:mm:ss'}}.</p> }
          @if (item.run) { <p>Dernier bail : {{item.run.leaseUntil | date:'HH:mm:ss'}}. Si le bail est expiré, le résultat reste à réconcilier; aucune autre exécution n’est lancée automatiquement.</p> }
          @if (item.progress.length) {
            <details><summary>Étapes et preuves conservées</summary>
              @for (step of item.progress; track step.requestId) {
                <h4>{{phaseLabel(step.phase)}} · étape {{step.iteration}} · {{step.at | date:'HH:mm:ss'}}</h4>
                <p>Exécution : <code>{{step.runId}}</code></p>
                @if (step.analysis) { <p>{{step.analysis}}</p> }
                <ul>@for (test of step.tests; track test.id) { <li>{{test.id}} : {{test.status}}</li> }</ul>
                @if (step.patch) { <pre>{{step.patch}}</pre> }
              }
            </details>
          }
          @if (item.result; as result) {
            @if (result.summary) { <p>{{result.summary}}</p> }
            <p>{{result.provenance.simulated ? 'Simulation : ces résultats ne qualifient pas une exécution réelle.' : 'Agent réel, tests dans un conteneur sans réseau.'}}</p>
            @if (result.provenance.model) { <p>Modèle : {{result.provenance.model}} · image : <code>{{result.provenance.testImage}}</code></p> }
            <h3>Résultat à examiner</h3><p>{{result.reason}}</p>
            <ul>@for (test of result.tests; track test.id) { <li>{{test.id}} : {{test.status}}</li> }</ul>
            @if (result.patch) { <details open><summary>Diff proposé</summary><pre data-og7="repair-diff">{{result.patch}}</pre></details> }
          }
          @if (uncertain()) {
            <p role="status">La réponse manque. Vérifiez le reçu avant toute nouvelle commande.</p>
            <button type="button" class="button" [disabled]="busy()" (click)="reconcile()">Vérifier le résultat</button>
          } @else if (api.canAdminister()) {
            <div class="repair-actions">
              @if (canAuthorize(item)) { <button class="button" type="button" data-og7="repair-authorize" (click)="prepare('authorize')">Autoriser cette préparation</button> }
              @if (item.state === 'running' || item.state === 'authorized') { <button class="button secondary" type="button" (click)="prepare('stop')">Demander l’arrêt</button> }
              @if (item.state === 'review_ready') {
                <button class="button" type="button" data-og7="repair-accept" (click)="prepare('accept')">Accepter la revue du diff</button>
                <button class="button secondary" type="button" (click)="prepare('revise')">Demander une reprise</button>
              }
            </div>
            @if (confirmation(); as action) {
              <form (ngSubmit)="send()" class="alert" data-og7="repair-confirmation">
                <p>{{action === 'authorize' ? 'Vous autorisez uniquement les fichiers et limites affichés ci-dessus.' : action === 'accept' ? 'Vous acceptez la revue de cette proposition; le code ne sera ni fusionné ni déployé.' : 'Confirmez la décision pour ce dossier et cette version.'}}</p>
                <label><input type="checkbox" name="agreement" [(ngModel)]="agreed"> J’ai relu le périmètre et je confirme.</label>
                <button class="button" type="submit" [disabled]="!agreed || busy()">Confirmer</button>
                <button class="button secondary" type="button" [disabled]="busy()" (click)="confirmation.set(null)">Annuler</button>
              </form>
            }
          }
        </article>
      }
    </div>
  `,
  styles: [`.repair-layout{display:grid;grid-template-columns:minmax(12rem,20rem) minmax(0,1fr);gap:1rem;margin-top:1rem}.repair-case{display:block;width:100%;text-align:left;padding:.8rem;margin-bottom:.5rem}.repair-actions{display:flex;flex-wrap:wrap;gap:.5rem;margin:1rem 0}pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:32rem;overflow:auto}code{overflow-wrap:anywhere}form label{display:block;margin:1rem 0}@media(max-width:760px){.repair-layout{grid-template-columns:minmax(0,1fr)}}`],
})
export class RepairsComponent {
  readonly api = inject(ApiService);
  readonly cases = signal<RepairCase[]>([]); readonly selected = signal<RepairCase | null>(null);
  readonly enabled = signal(false); readonly busy = signal(false); readonly error = signal('');
  readonly confirmation = signal<RepairCommand['action'] | null>(null);
  readonly uncertain = signal<{caseId: string; requestId: string} | null>(null);
  private confirmationRevision = 0; agreed = false;
  module: RepairCase['module'] = 'configuration'; sourceRevision = '';
  constructor() {
    void this.load();
    const timer = setInterval(() => { if (!this.busy() && !this.confirmation()) void this.load(false); }, 5000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }
  async load(showBusy = true): Promise<void> {
    if (this.busy()) return;
    if (showBusy) this.busy.set(true);
    try {
      const capability = await this.api.get<{enabled: boolean}>('/repair-cases/capability'); this.enabled.set(capability.enabled);
      if (!capability.enabled) { this.cases.set([]); this.selected.set(null); return; }
      const { items } = await this.api.get<{items: RepairCase[]}>('/repair-cases'); this.cases.set(items);
      const selected = this.selected(); if (selected) this.selected.set(items.find(item => item.id === selected.id) ?? null);
      else if (items[0]) this.selected.set(items[0]);
      this.error.set('');
    } catch (error) { this.error.set(this.api.message(error)); }
    finally { if (showBusy) this.busy.set(false); }
  }
  choose(item: RepairCase): void { this.selected.set(item); this.confirmation.set(null); this.agreed = false; }
  async observe(): Promise<void> {
    if (this.busy() || this.uncertain() || !/^[a-f0-9]{40}$/.test(this.sourceRevision)) return;
    this.busy.set(true); this.error.set('');
    const requestId = crypto.randomUUID();
    const codes = { configuration: 'not_configured', connection: 'connection_unavailable', relay: 'relay_unavailable', database: 'schema_required' };
    try {
      const item = await this.api.post<RepairCase>('/repair-cases', { schemaVersion: '1.0', requestId, application: 'funding-platform', module: this.module, sourceRevision: this.sourceRevision, codes: [codes[this.module]] });
      this.cases.update(items => [item, ...items.filter(other => other.id !== item.id)]); this.choose(item);
    } catch (error) { if (!(error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500)) this.uncertain.set({caseId: '', requestId}); this.error.set(this.api.message(error)); }
    finally { this.busy.set(false); }
  }
  canAuthorize(item: RepairCase): boolean { return ['awaiting_authorization', 'changes_requested', 'failed', 'needs_human', 'cancelled'].includes(item.state) && item.attempts < item.plan.maxAttempts; }
  prepare(action: RepairCommand['action']): void {
    if (this.busy() || this.uncertain() || !this.selected()) return;
    this.confirmationRevision = this.selected()!.revision; this.agreed = false; this.confirmation.set(action);
  }
  async send(): Promise<void> {
    const item = this.selected(), action = this.confirmation();
    if (!item || !action || !this.agreed || this.busy() || this.uncertain()) return;
    const confirmations = { authorize: 'AUTHORIZE_ISOLATED_REPAIR', stop: 'STOP_REPAIR', accept: 'ACCEPT_REPAIR_REVIEW', revise: 'REQUEST_REPAIR_REVISION' } as const;
    const requestId = crypto.randomUUID(); this.busy.set(true); this.error.set('');
    try {
      const result = await this.api.post<RepairCase>(`/repair-cases/${item.id}/commands`, { requestId, expectedRevision: this.confirmationRevision, action, confirmation: confirmations[action], ...(action === 'authorize' ? { planHash: item.planHash } : {}) });
      this.selected.set(result); this.confirmation.set(null); this.agreed = false;
    } catch (error) { if (!(error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500)) this.uncertain.set({ caseId: item.id, requestId }); this.confirmation.set(null); this.error.set(this.api.message(error)); }
    finally { this.busy.set(false); }
  }
  async reconcile(): Promise<void> {
    const pending = this.uncertain(); if (!pending || this.busy()) return;
    this.busy.set(true);
    try { const receipt = await this.api.get<RepairCase>(pending.caseId ? `/repair-cases/${pending.caseId}/receipts/${pending.requestId}` : `/repair-cases/observation-receipts/${pending.requestId}`); this.selected.set(receipt); this.uncertain.set(null); this.error.set(''); }
    catch { this.error.set('Le reçu n’est pas disponible. Le résultat reste inconnu; aucune commande n’a été renvoyée.'); }
    finally { this.busy.set(false); }
  }
  stateLabel(item: RepairCase): string {
    if (item.state === 'running' && item.run && Date.parse(item.run.leaseUntil) <= Date.now()) return 'Résultat inconnu — bail expiré';
    if (item.state === 'authorized' && item.authorization && Date.parse(item.authorization.expiresAt) <= Date.now()) return 'Autorisation expirée';
    return this.label(item.state);
  }
  label(state: RepairCase['state']): string {
    return ({ awaiting_authorization: 'Plan à autoriser', authorized: 'Autorisé, en attente de l’agent', running: 'Préparation en cours', stop_requested: 'Arrêt demandé', cancelled: 'Arrêt confirmé', needs_human: 'Intervention humaine nécessaire', failed: 'Préparation échouée', review_ready: 'Diff à examiner', accepted: 'Revue acceptée', changes_requested: 'Reprise à autoriser' })[state];
  }
  phaseLabel(phase: string): string {
    return ({ snapshot_ready: 'Copie isolée prête', baseline_checked: 'Tests avant correction', patch_prepared: 'Correction proposée', tests_finished: 'Tests après correction' } as Record<string, string>)[phase] ?? phase;
  }
}
