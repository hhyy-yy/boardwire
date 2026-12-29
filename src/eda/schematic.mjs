// Each function runs inside one EDA renderer, with no closure and no Node APIs.
// Keep opening a tab separate from waiting for its canvas and reading the file.
// Inter-step parameters are passed as data via --args, never source substitution.
export async function locatePage(eda, { timeoutMs }) {
  const project = eda.dmt_Project;
  if (!eda.sys_Environment.isClient()) return { error: 'CLIENT' };
  if (!(await project.waitForReady(undefined, timeoutMs))) {
    const state = await project.getReadyState();
    return { error: state === 'failed' ? 'PROJECT' : 'LOADING' };
  }
  const current = await project.getCurrentProjectInfo();
  if (!current?.uuid) return { error: 'LOADING' };
  const boards = await eda.dmt_Board.getAllBoardsInfo();
  const drawings = await eda.dmt_Schematic.getAllSchematicsInfo();
  const pages = await eda.dmt_Schematic.getAllSchematicPagesInfo();
  if (!Array.isArray(boards) || boards.length !== 1) return { error: 'BOARDS' };
  if (!Array.isArray(drawings) || drawings.length !== 1) return { error: 'DRAWINGS' };
  if (!Array.isArray(pages) || pages.length !== 1) return { error: 'PAGES' };
  const [board] = boards, [drawing] = drawings, [page] = pages;
  if (!drawing.uuid || !page.uuid || board.schematic?.uuid !== drawing.uuid ||
      page.parentSchematicUuid !== drawing.uuid || drawing.page?.length !== 1 ||
      drawing.page[0].uuid !== page.uuid || drawing.parentProjectUuid !== current.uuid ||
      board.parentProjectUuid !== current.uuid) return { error: 'RELATION' };
  return {
    ok: true, projectId: current.uuid, pageId: page.uuid, board: board.name,
    schematic: drawing.name, page: page.name, editorVersion: eda.sys_Environment.getEditorCurrentVersion(),
  };
}

export async function openPage(eda, { projectId, pageId }) {
  if ((await eda.dmt_Project.getCurrentProjectInfo())?.uuid !== projectId) return { error: 'CHANGED' };
  const editor = eda.dmt_EditorControl;
  const tabId = await editor.openDocument(pageId);
  if (!tabId || !(await editor.activateDocument(tabId))) return { error: 'ACTIVATION' };
  if (!(await editor.waitForDocumentReady(tabId, 45000))) return { error: 'DOCUMENT' };
  return { ok: true, tabId };
}

export async function readNetlist(eda, { projectId, pageId, tabId }) {
  async function correctPage() {
    const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
    return doc?.uuid === pageId && doc.tabId === tabId &&
      (!doc.parentProjectUuid || doc.parentProjectUuid === projectId) &&
      (await eda.dmt_Project.getCurrentProjectInfo())?.uuid === projectId;
  }
  if (!(await correctPage())) return { error: 'CHANGED' };
  const stable = await eda.sch_Document.waitForAllDocsConsistent({ timeoutMs: 45000 });
  if (stable?.ok !== true || stable.timeout === true) return { error: 'CONSISTENCY' };
  if (!(await correctPage())) return { error: 'CHANGED' };
  const file = await eda.sch_ManufactureData.getNetlistFile('BoardWire', 'JLCEDA');
  if (!file?.size || typeof file.text !== 'function') return { error: 'EMPTY' };
  const text = await file.text();
  if (!(await correctPage())) return { error: 'CHANGED' };
  return { ok: true, text, bytes: file.size };
}
