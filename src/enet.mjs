// Keep file parsing independent of the editor. Only fields actually used for
// connector identity and connectivity are carried into a BoardWire report.
function problem(code, message) {
  return Object.assign(new Error(message), { code });
}

// Syntax belongs to JSON.parse. On valid input, only a string followed by ':' is
// an object key. A second, non-recursive pass prevents duplicate-key overwrite.
function rejectDuplicateKeys(text, label) {
  const objects = [];
  for (let i = 0; i < text.length; i++) {
    const token = text[i];
    if (token === '{') objects.push(new Set());
    if (token === '}') objects.pop();
    if (token !== '"') continue;
    const start = i;
    while (text[++i] !== '"') {
      if (text[i] === '\\') i++;
    }
    let at = i + 1;
    while (at < text.length && /\s/.test(text[at])) at++;
    if (text[at] !== ':') continue;

    const key = JSON.parse(text.slice(start, i + 1));
    const seen = objects.at(-1);
    if (seen.has(key)) {
      throw problem('DUPLICATE_KEY', label + ' 含重复的 JSON 键（第 ' + (start + 1) + ' 个字符），请核对原文件。');
    }
    seen.add(key);
  }
}

export function parseJsonStrict(input, label = '输入') {
  let text, value;
  try {
    if (typeof input === 'string') text = input.replace(/^\uFEFF/, '');
    else if (input instanceof Uint8Array) text = new TextDecoder('utf-8', { fatal: true }).decode(input);
    else throw new TypeError();
    value = JSON.parse(text);
  } catch {
    // V8's native SyntaxError can contain a fragment of a private input.
    throw problem('INVALID_JSON', label + ' 不是有效的 UTF-8 JSON 文件，请检查编码、逗号和括号。');
  }
  rejectDuplicateKeys(text, label);
  return value;
}

// Identifiers are literal. Treat invisible controls and padding as errors
// rather than silently changing the network to which a role would apply.
export function isIdentifier(value) {
  return typeof value === 'string' && value.length > 0 && value.trim() === value &&
    !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value);
}

export function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function pinEvidence(ref, pin, info) {
  if (!isIdentifier(pin) || !isRecord(info)) {
    throw problem('INVALID_PIN', ref + ' 的 pinInfoMap 含无效的针号或引脚数据。');
  }
  const endpoint = ref + '.' + pin;
  if (info.number !== pin || (Object.hasOwn(info, 'props') && (
    !isRecord(info.props) ||
    (Object.hasOwn(info.props, 'Pin Number') && info.props['Pin Number'] !== pin)
  ))) {
    throw problem('PIN_NUMBER_MISMATCH', endpoint + ' 的针号记录不一致，请核对 pinInfoMap 键、number 和 Pin Number。');
  }
  // An explicit NC is evidence. A missing net field is a malformed export.
  if (info.net === '' || info.net === null) return { pin, net: '' };
  if (!isIdentifier(info.net)) {
    throw problem('INVALID_NET', endpoint + ' 缺少有效的 net 字段，请重新导出原生网表。');
  }
  return { pin, net: info.net };
}

function readEnet(text) {
  const netlist = parseJsonStrict(text, '网表');
  if (!isRecord(netlist) || !isRecord(netlist.components)) {
    throw problem('INVALID_ENET', '原生 .enet 网表必须包含 components 对象，请核对导出格式。');
  }
  if (netlist.version !== '2.0.0') {
    throw problem('UNSUPPORTED_ENET', '网表版本缺失或暂不支持，请导出 2.0.0 版原生 .enet 网表。');
  }

  return netlist;
}

function* componentEntries(netlist) {
  for (const component of Object.values(netlist.components)) {
    if (!isRecord(component) || !isRecord(component.props)) {
      throw problem('INVALID_COMPONENT', '网表含无法识别的元器件记录，请核对 components 和 props。');
    }
    const designator = component.props.Designator;
    if (designator !== undefined && designator !== '' && !isIdentifier(designator)) {
      throw problem('INVALID_REF', '网表中的元器件位号无效，请检查 Designator 是否含首尾空格或控制字符。');
    }
    yield { ref: designator, component };
  }
}

function readPins(ref, component, { allowEmpty = false } = {}) {
  if (!isRecord(component.pinInfoMap) || (!allowEmpty && !Object.keys(component.pinInfoMap).length)) {
    throw problem('EMPTY_PIN_MAP', ref + ' 缺少可用的 pinInfoMap，请检查连接器的引脚定义。');
  }
  return Object.entries(component.pinInfoMap).map(([pin, info]) => pinEvidence(ref, pin, info));
}

// Inventory and single-connector lookup share exactly the same interpretation
// of a labelled component. Duplicate references remain visible for correction.
export function inspectEnet(text) {
  const netlist = readEnet(text);
  const components = [];
  const occurrences = new Map();
  let unlabeled = 0;
  for (const { ref, component } of componentEntries(netlist)) {
    if (!ref) {
      unlabeled++;
      continue;
    }
    // A labelled mechanical part can have zero pins. Retain its identity in
    // the inventory without allowing an empty connector to pass lookup.
    components.push({ ref, pinCount: readPins(ref, component, { allowEmpty: true }).length });
    occurrences.set(ref, (occurrences.get(ref) ?? 0) + 1);
  }
  for (const item of components) item.ambiguous = occurrences.get(item.ref) > 1;
  const order = new Intl.Collator('zh-CN', { numeric: true });
  components.sort((a, b) => order.compare(a.ref, b.ref));
  return { version: netlist.version, components, unlabeled };
}

export function parseEnet(text, ref) {
  if (!isIdentifier(ref)) throw problem('INVALID_REF', '请指定非空的目标连接器位号。');
  const netlist = readEnet(text);
  let found;
  for (const entry of componentEntries(netlist)) {
    if (entry.ref !== ref) continue;
    if (found) throw problem('AMBIGUOUS_REF', '位号 ' + ref + ' 重复，无法唯一定位，请检查标注或分部件。');
    found = entry.component;
  }
  if (!found) throw problem('REF_NOT_FOUND', '网表中未找到位号 ' + ref + '，请检查板版本、位号和大小写。');
  return { version: netlist.version, ref, pins: readPins(ref, found) };
}
