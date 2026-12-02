'use strict';
const STATUS_CLASSES = Object.freeze({'Approved':'approved','Not Approved':'notapproved','Pending Verification':'pending','Insufficient Information':'insufficient'});
const LABELS = Object.freeze({protection:'Protective system',worker_coverage:'Worker coverage',egress:'Access and egress',inspection:'Inspection',shield_movement:'Shield movement',extension_design:'Extension design',extension_egress:'Extension access and egress',task_scope:'Task scope',water_precautions:'Water precautions',spoil_controls:'Spoil controls',utility_locations:'Utility locations'});
function decisionLabel(id) {
  const name = String(id || 'Decision');
  return LABELS[name] || name.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
}
function statusClass(status) { return STATUS_CLASSES[status] || 'neutral'; }
function decisionUpdates(result) {
  const summary = result?.decision_summary || {};
  const findings = new Map((result?.task_decisions || []).filter(f => f.status).map(f => [f.decision_id, f]));
  const retired = new Set(summary.retired || []);
  const reassessed = new Set(summary.reassessed || []);
  // 'unchanged' includes reevaluations with the same outcome; it is NOT preservation.
  return {
    reassessed: [...reassessed].filter(id => !retired.has(id) && findings.has(id)).map(id => findings.get(id)),
    preserved: [...findings.values()].filter(f => !reassessed.has(f.decision_id) && !retired.has(f.decision_id)),
    retired: [...retired],
    unresolved: [...findings.values()].filter(f => f.status === 'Pending Verification' || f.status === 'Insufficient Information')
  };
}
function supportingPassages(result) {
  if (result?.citation_attribution === 'rule_supported') return result.cited_osha || [];
  if (result?.citation_attribution === 'retrieval_only') return [];
  const quotes = new Set((result?.model_paragraph_evidence || []).map(q => q.passage_id));
  return (result?.cited_osha || []).filter(p => quotes.has(p.id));
}
function officialUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && ['www.osha.gov','www.govinfo.gov','www.ecfr.gov'].includes(url.hostname)) return url.href;
  } catch {}
  return null;
}


if (typeof module !== 'undefined' && module.exports) {
  module.exports = {decisionUpdates, supportingPassages, statusClass, officialUrl};
} else {
const $ = (s) => document.querySelector(s);
const state = { csrf: null, scenario: null, branch: 'base', loading: false, cases: [], active: null, generation: 0 };
const D = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
};
async function api(path, method = 'GET', body) {
  const headers = { 'Accept': 'application/json' };
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    if (state.csrf) headers['X-CSRF-Token'] = state.csrf;
  }
  const response = await fetch(path, {
    method, headers, credentials: 'same-origin', cache: 'no-store',
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  let data;
  try { data = await response.json(); } catch { throw new Error('Invalid server response'); }
  if (!response.ok) throw new Error(data.error || 'Request failed: HTTP ' + response.status);
  return data;
}
function alertError(message) {
  $('#app-error').textContent = message || '';
}
function loggedIn(yes) {
  $('#login-screen').hidden = yes;
  $('#workspace').hidden = !yes;
  $('#logout').hidden = !yes;
  $('#connection').textContent = yes ? 'Secure session' : 'Sign in required';
  $('#settings').hidden = !yes;
  if (yes) { loadStatus(); restoreCases(); }
  else { $('#research').close(); }
}
async function boot() {
  try {
    const data = await api('/api/crs/web/session');
    state.csrf = data.csrf_token;
    loggedIn(Boolean(data.authenticated));
  } catch {
    loggedIn(false);
    $('#login-error').textContent = 'Unable to connect to the research service.';
  }
}
$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('#login-error').textContent = '';
  try {
    const result = await api('/api/crs/web/login', 'POST', { password: $('#password').value });
    $('#password').value = '';
    state.csrf = result.csrf_token;
    loggedIn(true);
  } catch (error) {
    $('#login-error').textContent = error.message;
  }
});
$('#logout').addEventListener('click', async () => {
  if (state.loading) return;
  try { await api('/api/crs/web/logout', 'POST', {}); } catch (err) { alertError(err.message); return; }
  state.csrf = null; state.generation++;
  state.cases = []; state.active = null;
  try { sessionStorage.removeItem(HISTORY_KEY); } catch {}
  clearScenario(); loggedIn(false);
});
async function loadStatus() {
  try {
    const s = await api('/api/crs/assistant/status');
    $('#corpus-state').textContent = s.corpus.ready ? 'READY' : 'NOT INDEXED';
    $('#model-state').textContent = s.model_configured ? 'AZURE LLM' : 'RULE BASED';
    const full = s.corpus.scope === 'full_part_1926';
    $('#corpus-state').textContent = s.corpus.ready ? (full ? 'FULL PART 1926' : 'PARTIAL SOURCE') : 'NOT INDEXED';
    $('#corpus-detail').textContent = s.corpus.ready ?
      (s.corpus.section_count || 'Unknown') + ' regulatory sections, ' +
      (s.corpus.subparts?.length || 'unknown') + ' subparts, and ' + s.corpus.chunks +
      ' indexed passages. Historical 2025 excerpts: ' + (s.corpus.reference_2025_chunks || 0) +
      '. Edition: ' + (s.corpus.edition || 'snapshot') + '. Indexed: ' + (s.corpus.retrieved_at || 'unknown') :
      'Official Part 1926 source-text archive is not installed. Regulatory coverage is incomplete.';
    const select = $('#subpart-filter');
    select.replaceChildren(new Option('All Part 1926 subparts', ''));
    for (const entry of (s.corpus.subparts || [])) {
      const description = String(entry.title || '').replace(/^Subpart\s+[A-Z]{1,2}\s*[—-]?\s*/i, '');
      select.add(new Option('Subpart ' + entry.code + ' · ' + description.slice(0, 42), entry.code));
    }
  } catch (err) { alertError(err.message); }
}
const HISTORY_KEY = 'crs-rag-assessments-v2';
const SCOPES = ['actual','proposed','hypothetical'];
const hardhat = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 48 48'); svg.setAttribute('aria-hidden','true');
  const path = document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d','M7 30h34v6H7zM11 30v-6a13 13 0 0 1 9-12V8h8v4a13 13 0 0 1 9 12v6M20 12v12M28 12v12');
  path.setAttribute('fill','none'); path.setAttribute('stroke','currentColor'); path.setAttribute('stroke-width','3');
  svg.append(path); return svg;
};
function newCase(scope = 'actual') {
  return { id: crypto.randomUUID(), sid: null, branch: 'base', scope, name: 'Untitled assessment', turns: [] };
}
function rememberCases() {
  // Only opaque server identifiers and scope, never report text or decisions.
  // This is a tab-local index; durable conversation history remains in the backend.
  try {
    sessionStorage.setItem(HISTORY_KEY, JSON.stringify({
      active: state.active?.id, cases: state.cases.filter(c => c.sid).map(({id,sid,branch,scope})=>({id,sid,branch,scope}))
    }));
  } catch {}
}
function renderSidebar() {
  const current = $('#current-assessment'), history = $('#assessment-history');
  current.replaceChildren(); history.replaceChildren();
  if (!state.active) return;
  const label = D('div','history-item active',state.active.name);
  current.append(label);
  for (const c of state.cases.filter(c => c !== state.active && (c.sid || c.turns.length))) {
    const button = D('button','history-item',c.name);
    button.type='button'; button.disabled=state.loading;
    if (c.scope !== 'actual') button.append(D('small','',c.scope));
    button.addEventListener('click',()=>selectCase(c));
    history.append(button);
  }
  if (!history.children.length) history.append(D('p','muted','No previous assessments.'));
  $('#scope').value=state.active.scope;
}
function setBusy(value) {
  state.loading=value;
  for (const id of ['send','reset-scenario','scope','logout']) $('#'+id).disabled=value;
  $('#send').setAttribute('aria-label',value?'Analyzing assessment':'Analyze assessment');
  $('#send').setAttribute('aria-busy',String(value));
  renderSidebar();
}
function renderAssessment(result) {
  const status=result?.status, overall=$('#current-status');
  overall.className='overall '+statusClass(status);
  overall.replaceChildren();
  if (status && STATUS_CLASSES[status]) {
    overall.append(D('span','status-symbol',status==='Approved'?'✓':status==='Not Approved'?'×':status==='Pending Verification'?'⚠':'?'));
  }
  overall.append(D('span','',STATUS_CLASSES[status]?status:'Not assessed'));
  const warning=$('#status-warning');
  warning.hidden=!result?.warnings?.includes('Requires Expert Review');
  warning.textContent=warning.hidden?'':'Requires Expert Review';
  const root=$('#current-decisions'), updates=$('#change-summary');
  root.replaceChildren(); updates.replaceChildren();
  $('#raw-response').textContent=result?JSON.stringify(result,null,2):'';
  if (!result?.task_decisions?.some(f=>f.status)) root.append(D('p','muted','No scoped decisions recorded yet.'));
  for (const f of result?.task_decisions || []) {
    if (!f.status) continue;
    const item=D('div','finding');
    item.append(D('strong','',decisionLabel(f.decision_id)), D('span','status-text '+statusClass(f.status),STATUS_CLASSES[f.status]?f.status:'Status unavailable'));
    root.append(item);
  }
  if (!result) updates.append(D('p','muted','Decision updates will appear here.'));
  else if (!result.task_decisions?.length && !result.decision_summary?.retired?.length) updates.append(D('p','muted','No scoped decision updates recorded.'));
  else {
    const groups=decisionUpdates(result);
    for (const [key,title] of [['reassessed','Reassessed'],['preserved','Preserved'],['retired','No longer applicable'],['unresolved','Still unresolved']]) {
      if (!groups[key].length) continue;
      const box=D('div','update '+key); box.append(D('h4','',title+' ('+groups[key].length+')'));
      for (const f of groups[key]) {
        const row=D('div','update-item');
        row.append(D('strong','',decisionLabel(typeof f==='string'?f:f.decision_id)));
        if (key==='reassessed') {
          row.append(D('p','',f.triggers?.length?'Changed conditions: '+f.triggers.map(x=>x.replaceAll('_',' ')).join(', '):'Assessment evaluated.'));
          const same=f.previous_status===f.status;
          row.append(D('span','status-text '+statusClass(f.status),same?'Status unchanged: '+f.status:(f.previous_status?f.previous_status+' → ':'')+f.status));
        } else if (key==='preserved') row.append(D('p','','No relevant conditions changed.'));
        else if (key==='unresolved') row.append(D('p','',f.reason||'Verification or information remains outstanding.'));
        else row.append(D('p','','No longer applicable to the assessed conditions.'));
        box.append(row);
      }
      updates.append(box);
    }
  }
  renderEvidence(supportingPassages(result));
}
function appendMessage(kind, body, result) {
  if ($('#messages').querySelector('.empty-chat')) $('#messages').replaceChildren();
  const item=D('article','chat-bubble '+kind);
  if (kind==='assistant') {
    const heading=D('div','bubble-heading'); heading.append(hardhat(),D('span','','CRS-RAG')); item.append(heading);
  }
  item.append(D('p','',body || 'No response provided.'));
  if (result) {
    if (result.conflicts?.length) item.append(D('p','','Conflicting reports: '+result.conflicts.join('; ')));
    const actions=(result.required_actions||[]).filter(action=>action && !String(body||'').includes(action));
    if (actions.length) {
      item.append(D('h4','','Required actions')); const ul=D('ul');
      for (const action of actions) ul.append(D('li','',action)); item.append(ul);
    }
    const evidence=supportingPassages(result), seen=new Set();
    if (evidence.length) {
      const p=D('p','reference-line','OSHA references: ');
      for (const source of evidence) {
        const cite=source.citation||source.id;
        if (!cite||seen.has(cite)) continue;
        if (seen.size) p.append(document.createTextNode(', ')); seen.add(cite);
        const url=officialUrl(source.source_url);
        if (url) { const a=D('a','',cite); a.href=url; a.target='_blank'; a.rel='noopener noreferrer'; p.append(a); }
        else p.append(document.createTextNode(cite));
      }
      if (seen.size) item.append(p);
    } else if (result.retrieved_osha?.length) {
      item.append(D('p','evidence-note','Related OSHA passages were retrieved, but supporting citations were not verified.'));
    }
    if (result.warnings?.includes('Requires Expert Review')) item.append(D('p','evidence-note','Requires Expert Review.'));
    if (result.mode && result.mode!=='azure_openai') item.append(D('p','evidence-note','Rule-based assessment; live model inference not used.'));
  }
  $('#messages').append(item); $('#messages').scrollTop=$('#messages').scrollHeight;
}
function renderConversation() {
  const c=state.active;
  $('#messages').replaceChildren();
  if (!c?.turns.length) {
    const empty=D('div','empty-chat');
    empty.append(D('h3','','Start with a site description'),D('p','',c?.branch!=='base'?'This branch has inherited site facts. Submit a report to assess its own conditions.':'Describe the work and known site conditions. You can correct or update them in later messages.'));
    $('#messages').append(empty);
  }
  for (const turn of c?.turns || []) {
    appendMessage('user',turn.user_text);
    appendMessage('assistant',turn.result.answer,turn.result);
  }
  renderAssessment(c?.turns.at(-1)?.result);
}
function resetDetails() {
  $('#scenario-id').textContent='New assessment'; $('#version').textContent='No state yet';
  for (const name of ['decisions','graph','history']) $('#'+name).replaceChildren(D('p','muted','No scenario data yet.'));
  $('#conversation-state').textContent='Ready to begin';
}
function clearScenario() {
  state.scenario=null; state.branch='base';
  resetDetails(); renderSidebar(); renderConversation(); alertError('');
}
function startNew(scope='actual') {
  if (state.loading) return;
  state.cases=state.cases.filter(c=>c.sid||c.turns.length);
  const c=newCase(scope); state.cases.unshift(c); state.active=c;
  clearScenario(); rememberCases(); $('#message').value='';
}
async function selectCase(c) {
  if (state.loading) return;
  alertError(''); setBusy(true);
  try {
    let view=null, turns=c.turns;
    if (c.sid) {
      const path=encodeURIComponent(c.sid), branch=encodeURIComponent(c.branch);
      [view,turns]=await Promise.all([api('/api/crs/scenarios/'+path+'?branch='+branch),api('/api/crs/assistant/'+path+'/history?branch='+branch)]);
    }
    c.turns=turns; state.active=c; state.scenario=view; state.branch=c.branch;
    if (c.name==='Untitled assessment' && turns.length) c.name=turns[0].user_text.slice(0,55);
    renderSidebar(); renderConversation(); resetDetails(); $('#message').value='';
    if (view) { renderScenario(view); await refreshDetails(); }
    rememberCases();
  } catch(err) { alertError(err.message); }
  finally { setBusy(false); }
}
async function restoreCases() {
  let saved={};
  try { saved=JSON.parse(sessionStorage.getItem(HISTORY_KEY)||'{}'); } catch {}
  state.cases=(Array.isArray(saved.cases)?saved.cases:[]).filter(c=>c&&typeof c.id==='string'&&typeof c.sid==='string'&&typeof c.branch==='string'&&SCOPES.includes(c.scope)).map((c,i)=>({...c,name:'Assessment '+(i+1),turns:[]}));
  state.active=null;
  const c=state.cases.find(x=>x.id===saved.active)||state.cases[0];
  startNew();
  if (c) {
    await selectCase(c);
    if (state.active===c && c.turns.length) c.name=c.turns[0].user_text.slice(0,55);
    // Hydrate labels from authenticated, persisted conversations, not browser storage.
    const generation=state.generation;
    await Promise.all(state.cases.filter(x=>x.sid&&x!==c).map(async x=>{
      try { const turns=await api('/api/crs/assistant/'+encodeURIComponent(x.sid)+'/history?branch='+encodeURIComponent(x.branch));
        if (generation===state.generation && turns.length) x.name=turns[0].user_text.slice(0,55);
      } catch {}
    }));
    if (generation===state.generation) renderSidebar();
  }
}
$('#reset-scenario').addEventListener('click',()=>startNew());
$('#settings').addEventListener('click',()=>$('#research').showModal());
$('#scope').addEventListener('change',async event=>{
  const scope=event.target.value, parent=state.active;
  if (!parent||scope===parent.scope||state.loading) return;
  if (scope==='actual') {
    const base=state.cases.find(c=>c.sid&&c.sid===parent.sid&&c.branch==='base'&&c.scope==='actual');
    if (base) await selectCase(base); else startNew('actual');
    return;
  }
  if (!parent.sid) { startNew(scope); return; }
  setBusy(true); alertError('');
  try {
    const name=scope+'-'+crypto.randomUUID().replaceAll('-','').slice(0,20);
    const view=await api('/api/crs/scenarios/'+encodeURIComponent(parent.sid)+'/branches','POST',{name,from_branch:parent.branch});
    const c=newCase(scope); c.sid=view.scenario_id; c.branch=view.branch; c.name=parent.name.slice(0,55)+' ('+scope+')';
    state.cases.unshift(c); state.active=c; state.scenario=view; state.branch=c.branch;
    resetDetails(); renderScenario(view); renderConversation(); await refreshDetails(); rememberCases(); $('#message').value='';
  } catch(err) { alertError(err.message); }
  finally { setBusy(false); }
});
function renderScenario(view) {
  $('#scenario-id').textContent = view.scenario_id || 'New scenario';
  $('#version').textContent = 'Version ' + view.version + ' · ' + state.branch;
  const decisions = $('#decisions');
  decisions.replaceChildren();
  for (const item of (view.decisions || [])) {
    const box = D('article', 'decision');
    const heading = D('div', 'decision-head');
    heading.append(D('strong', '', item.decision_id.replaceAll('_', ' ')),
                   D('span', 'status ' + String(item.status).toLowerCase(), item.status));
    box.append(heading, D('p', '', item.rationale || 'Not determined'));
    box.append(D('small', '', 'Evaluated ' + item.evaluation_count + ' time(s); version ' + item.evaluated_version));
    decisions.append(box);
  }
  if (view.reassessed_decisions?.length) {
    $('#conversation-state').textContent = 'Reassessed: ' + view.reassessed_decisions.join(', ');
  } else {
    $('#conversation-state').textContent = 'Version ' + view.version + ' saved';
  }
}
function renderEvidence(list, rootSelector = '#evidence') {
  const root = $(rootSelector);
  root.replaceChildren();
  if (!list?.length) return root.append(D('p', 'muted', 'No supporting paragraph identified.'));
  for (const item of list) {
    const article = D('article', 'source-result');
    const heading = D('div', 'source-heading');
    heading.append(D('strong', '', item.citation || item.id || 'OSHA provision'));
    let url = null;
    try {
      url = new URL(item.source_url);
      if (url.protocol !== 'https:' || !['www.osha.gov', 'www.govinfo.gov', 'www.ecfr.gov'].includes(url.hostname)) url = null;
    } catch { url = null; }
    if (url) {
      const link = D('a', '', 'View official text ↗');
      link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
      heading.append(link);
    }
    article.append(heading);
    if (item.subpart) {
      article.append(D('small', 'source-edition', 'Subpart ' + item.subpart + ' · ' + (item.title || 'Construction safety provision')));
    }
    if (item.edition) {
      article.append(D('small', 'source-edition',
        'Annual edition ' + item.edition + (item.pdf_page ? ' · PDF page ' + item.pdf_page : '')));
    } else {
      article.append(D('small', 'source-edition', 'Official source-text retrieval snapshot'));
    }
    article.append(D('p', '', (item.text || item.summary || '').slice(0, 900)));
    root.append(article);
  }
}
async function refreshDetails() {
  if (!state.scenario) return;
  const sid = encodeURIComponent(state.scenario.scenario_id);
  const branch = encodeURIComponent(state.branch);
  try {
    const [graph, history] = await Promise.all([
      api('/api/crs/assistant/' + sid + '/graph?branch=' + branch),
      api('/api/crs/scenarios/' + sid + '/history?branch=' + branch)
    ]);
    const graphRoot = $('#graph');
    graphRoot.replaceChildren();
    const defined = graph.deterministic_edges || [];
    const suggested = graph.proposed_edges || [];
    const rollup = {};
    for (const edge of defined) (rollup[edge.decision_id] ||= []).push(edge.condition_key);
    for (const [name, conditions] of Object.entries(rollup)) {
      graphRoot.append(D('div', 'graph-edge', name.replaceAll('_', ' ') + ' ← ' + conditions.join(', ')));
    }
    for (const edge of suggested) {
      graphRoot.append(D('div', 'graph-edge proposed', 'PROPOSED · ' + edge.decision_id + ' ← ' + edge.condition_key + ' (' + edge.review_status + ')'));
    }
    for (const candidate of (graph.candidate_decisions || [])) {
      const card = D('div', 'graph-edge proposed',
        'CANDIDATE · ' + candidate.decision_id + ': ' + candidate.status +
        ' · evaluated ' + candidate.evaluation_count + ' time(s) · ' + candidate.review_status);
      card.append(D('div', '', candidate.rationale));
      graphRoot.append(card);
    }
    const hist = $('#history');
    hist.replaceChildren();
    for (const event of (history.state_events || []).slice().reverse()) {
      const row = D('div', 'history-entry');
      row.append(D('strong', '', 'v' + event.version + ' · ' + (event.operation || event.op)),
                 D('small', '', JSON.stringify(event.changes || event.changed || {}).slice(0, 250)));
      hist.append(row);
    }
    if (!hist.children.length) hist.append(D('p', 'muted', 'No state events.'));
  } catch (err) { alertError(err.message); }
}
$('#source-browser-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const query = $('#source-browser-q').value.trim();
  if (!query) return;
  const subpart = $('#subpart-filter').value;
  const root = $('#browser-results');
  root.replaceChildren(D('p', 'muted', 'Searching the indexed OSHA text...'));
  try {
    const params = new URLSearchParams({q: query, limit: '10'});
    if (subpart) params.set('subpart', subpart);
    const result = await api('/api/crs/assistant/search?' + params.toString());
    renderEvidence(result.chunks || [], '#browser-results');
  } catch (err) {
    root.replaceChildren(D('p', 'form-error', err.message));
  }
});

$('#message-form').addEventListener('submit',async event=>{
  event.preventDefault(); if (state.loading||!state.active) return;
  const text=$('#message').value.trim(); if(!text) return;
  const c=state.active;
  setBusy(true); alertError('');
  try {
    const result=await api('/api/crs/assistant','POST',{text,scenario_id:c.sid||undefined,expected_version:state.scenario?.version,branch:c.branch});
    if (!STATUS_CLASSES[result.status] || typeof result.answer!=='string') throw new Error('Unexpected assessment response.');
    c.turns.push({user_text:text,result});
    if (c.name==='Untitled assessment') c.name=text.slice(0,55);
    if(result.scenario) { state.scenario=result.scenario; c.sid=result.scenario.scenario_id; c.branch=result.scenario.branch; state.branch=c.branch; renderScenario(result.scenario); }
    renderConversation(); rememberCases(); $('#message').value='';
    if(result.scenario) await refreshDetails();
    if(result.warnings?.length) $('#conversation-state').textContent=result.warnings.join(' | ');
  } catch(err){ alertError(err.message); }
  finally {setBusy(false);}
});
boot();

}
