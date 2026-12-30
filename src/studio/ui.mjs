import {esc} from '../fleet/drawing.mjs';

const glyph = {
  check:'M4 12l5 5L20 6',
  wires:'M3 5h4v4H3zM3 15h4v4H3zM17 5h4v4h-4zM17 15h4v4h-4zM7 7c6 0 4 10 10 10M7 17c6 0 4-10 10-10',
  versions:'M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 18h7M17.5 14.5v7',
  net:'M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m14 0h3M2 15h3m14 0h3M9 9h6v6H9z',
  pulse:'M2 12h4l3-8 5 16 3-8h5',
  video:'M3 5h18v14H3zM10 8.8l5 3.2-5 3.2z',
  book:'M12 6c-3-2-5-2-10-2v15c5 0 7 0 10 2 3-2 5-2 10-2V4c-5 0-7 0-10 2v15',
  box:'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10',
  folder:'M3 19V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v11zM3 10h18',
  file:'M14 3H5v18h14V8zM14 3v6h5M8 13h8M8 17h5',
  upload:'M12 16V3m-5 5 5-5 5 5M3 14v6h18v-6',
  save:'M12 3v13m-5-5 5 5 5-5M3 16v5h18v-5',
  undo:'M4 10a8 8 0 1 1 1.8 8.2M4 4v6h6',
  back:'M3 6v6h6M3 12l3-3a8 8 0 0 1 14 6v3',
  lock:'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4M12 15v2',
  open:'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0M12 15v2',
  down:'M6 9l6 6 6-6',
  close:'M6 6l12 12M6 18 18 6',
  plus:'M12 4v16M4 12h16',
  warn:'M12 3 1.8 21h20.4zM12 9v5m0 3v.1',
  pass:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M7 12l3.6 3.5L17 9',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v5m0-9v.1',
  edit:'M4 16 16 4l4 4L8 20H4zM13 7l4 4M13 20h8',
  fork:'M6 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0M22 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0M4 6v2q0 4 5 4h6q5 0 5-4V6M12 12v6M14 20a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  cross:'M3 6h3c5 0 7 12 12 12h3M3 18h3c5 0 7-12 12-12h3M17 3l4 3-4 3m0 6 4 3-4 3',
  zoom:'M15 15l6 6M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M10 7v6m-3-3h6',
  spark:'M9 4l2.5 6 6 2.5-6 2.5L9 21l-2.5-6-6-2.5 6-2.5zM19 2v6m-3-3h6M19 16v5m-2.5-2.5h5',
  shield:'M12 2 4 5v7q0 7 8 10 8-3 8-10V5zM8 12l3 3 5-6',
};
export function ico(key,size=18) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" class="ic" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"><path d="${glyph[key]}"/></svg>`;
}

export function btn(action,label,name='',cls='',props='') {
  return `<button type="button" class="btn ${cls}" data-act="${action}" ${props}>${name ? ico(name) : ''}${esc(label)}</button>`;
}

export function tool(action,title,name,props='') {
  return `<button type="button" class="icon" data-act="${action}" aria-label="${esc(title)}" title="${esc(title)}" ${props}>${ico(name)}</button>`;
}

export function opt(value, label, on = false) {
  return `<option value="${esc(value)}" ${on ? 'selected' : ''}>${esc(label)}</option>`;
}

export function select(id, label, options, rest='') {
  return `<span class="select"><select ${id ? 'id="' + id + '"' : ''} aria-label="${esc(label)}" ${rest}>${options}</select>${ico('down',16)}</span>`;
}

export function field(id, label, value='', helper='', placeholder='') {
  return `<label>${esc(label)}<input type="text" id="${id}" maxlength="256" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off">${helper ? '<small>' + esc(helper) + '</small>' : ''}</label>`;
}

export function flag(status, text) {
  return `<span class="flag ${status}">${ico(status === 'pass' ? 'check' : status === 'review' ? 'info' : 'warn',15)}${esc(text)}</span>`;
}

export function table(head,rows,classes='') {
  return `<div class="scroll ${classes}"><table><thead><tr>${head.map(h => '<th scope="col">' + esc(h) + '</th>').join('')}</tr></thead><tbody>${rows.map(html=>{let i=0;return html.replaceAll('<td>',()=>'<td data-col="'+esc(head[i++])+'">');}).join('')}</tbody></table></div>`;
}

export function row(cols,attrs='') {
  return '<tr ' + attrs + '>' + cols.map(x => '<td>' + x + '</td>').join('') + '</tr>';
}

export function section(title,intro,inner,cls='') {
  return `<section class="panel ${cls}"><div class="inset"><h2>${title}</h2>${intro ? '<p class="muted">' + intro + '</p>' : ''}</div>${inner}</section>`;
}
