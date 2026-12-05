'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {decisionUpdates,supportingPassages,statusClass,officialUrl}=require('./app.js');
test('reassessed with unchanged outcome is not preserved',()=>{
  const a={decision_id:'protection',status:'Pending Verification',previous_status:'Pending Verification'};
  const b={decision_id:'egress',status:'Approved'};
  const c={decision_id:'inspection',status:'Not Approved'};
  const updates=decisionUpdates({task_decisions:[a,b,c],decision_summary:{reassessed:['protection','egress','retired_check'],unchanged:['protection','inspection'],changed:['egress'],retired:['retired_check']}});
  assert.deepEqual(updates.reassessed,[a,b]);
  assert.deepEqual(updates.preserved,[c]);
  assert.deepEqual(updates.retired,['retired_check']);
  assert.deepEqual(updates.unresolved,[a]);
});
test('no scoped assessment has no decision updates',()=>assert.deepEqual(decisionUpdates(null),{reassessed:[],preserved:[],retired:[],unresolved:[]}));
test('search hits are not treated as supporting citations',()=>{
  const p={id:'p',citation:'1926.651(c)(2)'};
  assert.deepEqual(supportingPassages({citation_attribution:'retrieval_only',cited_osha:[p]}),[]);
  assert.deepEqual(supportingPassages({citation_attribution:'rule_supported',cited_osha:[p]}),[p]);
  assert.deepEqual(supportingPassages({citation_attribution:'model_grounded',cited_osha:[p],model_paragraph_evidence:[{passage_id:'p'}]}),[p]);
});
test('only the four research statuses are styled',()=>{
  assert.equal(statusClass('Approved'),'approved');
  assert.equal(statusClass('Requires Expert Review'),'neutral');
});
test('official source link allowlist',()=>{
  assert.equal(officialUrl('https://www.govinfo.gov/test'),'https://www.govinfo.gov/test');
  assert.equal(officialUrl('https://evil.example/test'),null);
  assert.equal(officialUrl('javascript:alert(1)'),null);
});
