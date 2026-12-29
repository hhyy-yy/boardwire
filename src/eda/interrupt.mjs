import { ExportError } from './snapshot.mjs';

// Don't kill a child while it may be allocating a renderer. Stop between CLI
// commands, let the normal session and copy cleanup finish, then discard the run.
// Hosts with their own signal handlers retain control of their policy.
export async function withInterruptGuard(run, host = process) {
  let interrupted = false;
  const notify = () => { interrupted = true; };
  const signals = ['SIGINT', 'SIGTERM'].filter(signal => host.listenerCount(signal) === 0);
  const checkpoint = () => {
    if (interrupted) throw new ExportError('EDA_INTERRUPTED', '已收到中断请求，本次导出结果已作废。');
  };
  try {
    for (const signal of signals) host.on(signal, notify);
    const result = await run(checkpoint);
    checkpoint();
    return result;
  } catch (error) {
    if (interrupted && error?.code !== 'EDA_INTERRUPTED') {
      throw new ExportError('EDA_INTERRUPTED', '中断时客户端或文件操作未能完成，请核对专业版后台会话与临时副本。');
    }
    throw error;
  } finally {
    for (const signal of signals) host.off(signal, notify);
  }
}
