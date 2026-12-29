// These functions are serialized into the renderer of the temporary example.
// No path, target name or JavaScript can be supplied by a user at the CLI.
// Changing the two networks always uses data from the fixed J2 fixture.
export async function revisePair(eda, target) {
  const {projectId, schematicName, pageName, pageId, tabId, old, pair} = target;
  const active = async () => {
    const current = await eda.dmt_SelectControl.getCurrentDocumentInfo();
    return current?.uuid === pageId && current.tabId === tabId &&
      (!current.parentProjectUuid || current.parentProjectUuid === projectId) &&
      (await eda.dmt_Project.getCurrentProjectInfo())?.uuid === projectId;
  };
  if (!await active()) return {error:'CHANGED'};
  if (!Array.isArray(old) || old.length !== 2 || new Set(old).size !== 2 ||
      old.some(id => typeof id !== 'string' || !id.trim())) return {error:'DEMO_REMOVE'};
  if (!Array.isArray(pair) || pair.length !== 2 || new Set(pair.map(w => w?.net)).size !== 2 ||
      pair.some(w => !['SENSOR_TX','SENSOR_RX'].includes(w?.net) ||
        !Array.isArray(w.line) || w.line.length < 2 || w.line.some(p =>
          !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)))) return {error:'DEMO_ADD'};
  const address = {projectId, schematicName, pageName};
  const writer = eda.sch_SourcePrimitiveWire;
  for (const primitiveId of old) {
    const removed = await writer.remove({...address, primitiveId});
    if (removed?.ok !== true) return {error:'DEMO_REMOVE'};
  }
  const next = [];
  for (const {line,net} of pair) {
    const added = await writer.add({...address,line,net});
    if (added?.ok !== true || added.value?.net !== net ||
        typeof added.value.primitiveId !== 'string' || !added.value.primitiveId.trim()) return {error:'DEMO_ADD'};
    next.push(added.value.primitiveId);
  }
  if (new Set(next).size !== 2) return {error:'DEMO_ADD'};
  const persisted = await eda.sch_SourceDocument.waitForPersistReady({projectId,timeoutMs:45000});
  const state = persisted?.value;
  if (persisted?.ok !== true || !state || state.notApplicable || !Array.isArray(state.pendingDocs) ||
      state.pendingDocs.length !== 0 || (state.pendingManifest !== undefined && state.pendingManifest !== false)) {
    return {error:'DEMO_PERSIST'};
  }
  if (!await active()) return {error:'CHANGED'};
  return {ok:true, next, waitedMs:state.waitedMs ?? null};
}

export async function exportImage(eda, {projectId, pageId, tabId}) {
  const active = async () => {
    const current = await eda.dmt_SelectControl.getCurrentDocumentInfo();
    return current?.uuid === pageId && current.tabId === tabId &&
      (!current.parentProjectUuid || current.parentProjectUuid === projectId) &&
      (await eda.dmt_Project.getCurrentProjectInfo())?.uuid === projectId;
  };
  if (!await active()) return {error:'CHANGED'};
  const png = await eda.sch_ManufactureData.getPngFile('BoardWire', {width:1800});
  if (!png?.size) return {error:'DEMO_IMAGE'};
  const data = await new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onabort = reader.onerror = () => resolve(null);
    reader.readAsDataURL(png);
  });
  if (!data) return {error:'DEMO_IMAGE'};
  if (!await active()) return {error:'CHANGED'};
  return {ok:true, data};
}
