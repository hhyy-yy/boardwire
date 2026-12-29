import { makeClient } from './eda/cli.mjs';
import { withInterruptGuard } from './eda/interrupt.mjs';
import { exportCopy } from './eda/session.mjs';
import { ExportError, projectDigest, withProjectCopy } from './eda/snapshot.mjs';

/** Let a two-board run check both source hashes over its entire lifetime. */
export async function exportProjectHash(projectPath, { side } = {}) {
  try { return await projectDigest(projectPath); }
  catch (error) {
    if (side === 'left' || side === 'right') error.side = side;
    throw error;
  }
}

/** Export one saved .eprj3 manifest without opening it in the editor. */
export async function exportProject(projectPath, { cliPath, side } = {}) {
  try {
    return await withInterruptGuard(checkpoint => withProjectCopy(projectPath, async (copy, page) => {
      checkpoint();
      return exportCopy(copy, page, await makeClient(cliPath), checkpoint);
    }));
  } catch (cause) {
    const error = cause instanceof ExportError ? cause :
      new ExportError('EDA_IO', '工程复制或读取失败，请检查目录权限和临时空间。');
    if (side === 'left' || side === 'right') error.side = side;
    throw error;
  }
}
