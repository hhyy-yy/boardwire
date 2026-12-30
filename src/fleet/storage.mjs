// Editable files must survive the same UTF-8 limit on the next open.
export const MAX_DESIGN_BYTES = 8 * 1024 ** 2;
const fits = text => text.length <= MAX_DESIGN_BYTES &&
  new TextEncoder().encode(text).byteLength <= MAX_DESIGN_BYTES;

export function designText(value) {
  const pretty = JSON.stringify(value, null, 2) + '\n';
  if (fits(pretty)) return pretty;
  const compact = JSON.stringify(value);
  if (fits(compact)) return compact;
  throw Object.assign(new Error('工作区或配置超过 8 MiB，无法保存后重新打开。请减少连接器或对照版次。'),
    {code:'DESIGN_SIZE'});
}
