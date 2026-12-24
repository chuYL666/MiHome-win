import {haierSwitchOn, haierValueText, type HaierAttribute, type HaierDevice, type HaierSnapshot} from '../haier';
import type {MideaControl, MideaDevice, MideaSnapshot} from '../midea';
import {element} from './dom';
import './third-party.css';

interface ControlHost {
  busy: () => boolean;
  control: (deviceId: string, values: Record<string, unknown>) => Promise<void>;
}

export interface ThirdPartyHost extends ControlHost {
  snapshot: () => HaierSnapshot | undefined;
  loading: () => boolean;
  error: () => string | undefined;
  login: (phone: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => void;
  openDevice: (id: string) => void;
  closeDevice: () => void;
}

export interface MideaHost extends ControlHost {
  snapshot: () => MideaSnapshot | undefined;
  loading: () => boolean;
  error: () => string | undefined;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => void;
  openDevice: (id: string) => void;
  closeDevice: () => void;
}

const onlineBadge = (online: boolean): HTMLElement => element('span', `third-party-status${online ? ' is-online' : ''}`, online ? '在线' : '离线');

function summaryValues(device: HaierDevice): string {
  const sensors = device.attributes.filter(attribute => attribute.kind === 'sensor').slice(0, 3);
  return sensors.map(attribute => `${attribute.desc} ${haierValueText(attribute)}`).join(' · ') || (device.productName || '海尔设备');
}

function mideaSummary(device: MideaDevice): string {
  return device.readings.slice(0, 3).map(reading => `${reading.label} ${reading.value}`).join(' · ') || (device.model || '美的设备');
}

/** 「第三方智能」房间页：海尔智家 + 美的美居（放在房间栏末尾，和共享设备并列）。 */
export function thirdPartyRoom(host: ThirdPartyHost, midea?: MideaHost): HTMLElement {
  const room = element('section', 'third-party-room');
  room.append(
    element('header', 'third-party-heading',
      element('div', 'third-party-heading-text',
        element('h2', '', '第三方智能'),
        element('p', '', `已接入：${midea ? '海尔智家、美的美居' : '海尔智家'}。登录对应品牌账号后，设备会显示在这里。`))),
  );
  room.append(haierSection(host));
  if (midea) room.append(mideaSection(midea));
  return room;
}

function loginForm(options: {
  brand: string; dot: string; hint: string; usernamePlaceholder: string; passwordPlaceholder: string;
  busy: boolean; failure?: string; onSubmit: (username: string, password: string) => void;
}): HTMLElement {
  const username = document.createElement('input');
  username.type = 'text'; username.autocomplete = 'username'; username.placeholder = options.usernamePlaceholder; username.className = 'third-party-input';
  const password = document.createElement('input');
  password.type = 'password'; password.autocomplete = 'current-password'; password.placeholder = options.passwordPlaceholder; password.className = 'third-party-input';
  const submit = element('button', 'button button-primary third-party-submit', options.busy ? '正在登录…' : '登录');
  submit.type = 'submit'; submit.disabled = options.busy;
  const message = element('p', 'third-party-error', options.failure ?? ''); message.hidden = !options.failure;
  const form = element('form', 'third-party-login',
    element('div', 'third-party-login-title', element('span', `third-party-brand-dot${options.dot ? ` ${options.dot}` : ''}`), options.brand),
    element('p', 'third-party-hint', options.hint),
    element('label', 'third-party-field', element('span', '', '账号'), username),
    element('label', 'third-party-field', element('span', '', '密码'), password),
    message, submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (options.busy) return;
    options.onSubmit(username.value.trim(), password.value);
  });
  return form;
}

function providerToolbar(account: string, status: HTMLElement, busy: boolean, onRefresh: () => void, onLogout: () => void): HTMLElement {
  const refresh = element('button', 'button button-small button-secondary', '刷新'); refresh.type = 'button'; refresh.disabled = busy; refresh.addEventListener('click', onRefresh);
  const logout = element('button', 'button button-small button-quiet', '退出登录'); logout.type = 'button'; logout.disabled = busy; logout.addEventListener('click', onLogout);
  return element('div', 'third-party-toolbar', element('span', 'third-party-account', account), status, element('span', 'third-party-toolbar-actions', refresh, logout));
}

function haierSection(host: ThirdPartyHost): HTMLElement {
  const section = element('section', 'third-party-provider');
  const snapshot = host.snapshot();
  if (!snapshot && host.loading()) {
    section.append(element('p', 'third-party-loading', '正在读取海尔设备…'));
    return section;
  }
  const state = snapshot ?? {loggedIn: false, phone: null, connected: false, error: null, devices: []};
  const failure = host.error() ?? state.error ?? undefined;
  if (!state.loggedIn) {
    section.append(loginForm({
      brand: '海尔智家', dot: '', busy: host.busy(), failure,
      usernamePlaceholder: '海尔智家手机号', passwordPlaceholder: '海尔智家密码',
      hint: '用海尔智家 App 的手机号和密码登录。账号只保存在本机，登录后海尔设备会出现在这里，可查看状态并控制开关、模式、温度等。',
      onSubmit: (phone, password) => { void host.login(phone, password); },
    }));
    return section;
  }
  const gateway = element('span', `third-party-gateway${state.connected ? ' is-online' : ''}`, state.connected ? '实时连接已建立' : '实时连接未建立（只能查看，暂时不能控制）');
  section.append(providerToolbar(`海尔智家 · ${state.phone ?? '已登录'}`, gateway, host.busy(), () => host.refresh(), () => { void host.logout(); }));
  if (failure) section.append(element('p', 'third-party-error', failure));
  if (!state.devices.length) {
    section.append(element('p', 'third-party-empty', host.loading() ? '正在读取海尔设备…' : '海尔账号下暂无设备。'));
    return section;
  }
  const grid = element('div', 'third-party-grid');
  for (const device of state.devices) {
    const card = element('button', `third-party-card${device.online ? '' : ' is-offline'}`,
      element('span', 'third-party-card-top', element('strong', 'third-party-card-name', device.name), onlineBadge(device.online)),
      element('span', 'third-party-card-model', device.productName || device.productCode || '海尔设备'),
      element('span', 'third-party-card-summary', summaryValues(device)));
    card.type = 'button';
    card.addEventListener('click', () => host.openDevice(device.id));
    grid.append(card);
  }
  section.append(grid);
  return section;
}

function mideaSection(host: MideaHost): HTMLElement {
  const section = element('section', 'third-party-provider');
  const snapshot = host.snapshot();
  if (!snapshot && host.loading()) {
    section.append(element('p', 'third-party-loading', '正在读取美的美居设备…'));
    return section;
  }
  const state = snapshot ?? {loggedIn: false, username: null, error: null, devices: []};
  const failure = host.error() ?? state.error ?? undefined;
  if (!state.loggedIn) {
    section.append(loginForm({
      brand: '美的美居', dot: 'is-midea', busy: host.busy(), failure,
      usernamePlaceholder: '美的美居账号（手机号/邮箱）', passwordPlaceholder: '美的美居密码',
      hint: '用美的美居 App 的账号和密码登录。账号只保存在本机；美的设备通过局域网直连（需与电脑在同一 Wi-Fi），刷新时会自动搜索局域网内的设备并读取状态。',
      onSubmit: (username, password) => { void host.login(username, password); },
    }));
    return section;
  }
  const anyOnline = state.devices.some(device => device.online);
  const gateway = element('span', `third-party-gateway${anyOnline ? ' is-online' : ''}`, anyOnline ? '局域网直连已建立' : '通过局域网自动发现设备');
  section.append(providerToolbar(`美的美居 · ${state.username ?? '已登录'}`, gateway, host.busy(), () => host.refresh(), () => { void host.logout(); }));
  if (failure) section.append(element('p', 'third-party-error', failure));
  if (!state.devices.length) {
    section.append(element('p', 'third-party-empty', host.loading() ? '正在读取美的美居设备…' : '美的美居账号下暂无设备。'));
    return section;
  }
  const grid = element('div', 'third-party-grid');
  for (const device of state.devices) {
    const typeText = device.kind ? `美的 ${device.kind}${device.supported ? '' : '（暂不支持控制）'}` : '美的设备';
    const card = element('button', `third-party-card${device.online ? '' : ' is-offline'}`,
      element('span', 'third-party-card-top', element('strong', 'third-party-card-name', device.name), onlineBadge(device.online)),
      element('span', 'third-party-card-model', device.model || typeText),
      element('span', 'third-party-card-summary', device.error && !device.online ? device.error : mideaSummary(device)));
    card.type = 'button';
    card.addEventListener('click', () => host.openDevice(device.id));
    grid.append(card);
  }
  section.append(grid);
  return section;
}

function mideaToAttribute(control: MideaControl): HaierAttribute {
  const value = control.kind === 'switch' ? !!control.on : control.value;
  return {
    name: control.name, desc: control.label, value,
    readable: true, writable: true, kind: control.kind,
    min: control.min ?? null, max: control.max ?? null, step: control.step ?? null,
    options: (control.options ?? []).map(option => ({value: option.value, label: option.label})),
  };
}

function controlRow(host: ControlHost, deviceId: string, online: boolean, attribute: HaierAttribute): HTMLElement {
  const disabled = !online || host.busy();
  const row = element('div', 'third-party-attr');
  if (attribute.kind === 'switch') {
    const on = haierSwitchOn(attribute.value);
    const toggle = element('button', `third-party-switch${on ? ' is-on' : ''}`, element('span', 'third-party-switch-thumb'), element('span', 'third-party-switch-label', on ? '开' : '关'));
    toggle.type = 'button'; toggle.setAttribute('role', 'switch'); toggle.setAttribute('aria-checked', String(on)); toggle.disabled = disabled;
    toggle.setAttribute('aria-label', attribute.desc);
    toggle.addEventListener('click', () => { void host.control(deviceId, {[attribute.name]: !on}); });
    row.append(element('span', 'third-party-attr-label', attribute.desc), toggle);
    return row;
  }
  if (attribute.kind === 'button') {
    const press = element('button', 'button button-small button-secondary', attribute.desc);
    press.type = 'button'; press.disabled = disabled;
    press.addEventListener('click', () => {
      const value = attribute.options[0]?.value ?? true;
      void host.control(deviceId, {[attribute.name]: value});
    });
    row.append(element('span', 'third-party-attr-label', attribute.desc), press);
    return row;
  }
  if (attribute.kind === 'select') {
    const select = document.createElement('select'); select.className = 'third-party-select'; select.disabled = disabled; select.setAttribute('aria-label', attribute.desc);
    let matched = false;
    for (const option of attribute.options) {
      const node = document.createElement('option');
      node.value = String(option.value); node.textContent = option.label;
      const selected = String(option.value) === String(attribute.value);
      node.selected = selected; matched = matched || selected;
      select.append(node);
    }
    if (!matched && attribute.value !== null && attribute.value !== undefined) {
      const node = document.createElement('option');
      node.value = String(attribute.value); node.textContent = `未知(${String(attribute.value)})`; node.selected = true;
      select.append(node);
    }
    select.addEventListener('change', () => {
      const option = attribute.options.find(item => String(item.value) === select.value);
      if (option) void host.control(deviceId, {[attribute.name]: option.value});
    });
    row.append(element('span', 'third-party-attr-label', attribute.desc), select);
    return row;
  }
  if (attribute.kind === 'number') {
    const input = document.createElement('input'); input.type = 'number'; input.className = 'third-party-number'; input.disabled = disabled;
    if (typeof attribute.min === 'number') input.min = String(attribute.min);
    if (typeof attribute.max === 'number') input.max = String(attribute.max);
    input.step = String(attribute.step ?? 1);
    const current = typeof attribute.value === 'number' ? attribute.value : Number(attribute.value);
    input.value = Number.isFinite(current) ? String(current) : '';
    const apply = element('button', 'button button-small button-secondary', '设置'); apply.type = 'button'; apply.disabled = disabled;
    apply.addEventListener('click', () => {
      const value = Number(input.value);
      if (!Number.isFinite(value)) return;
      void host.control(deviceId, {[attribute.name]: value});
    });
    row.append(element('span', 'third-party-attr-label', attribute.desc), element('span', 'third-party-number-row', input, apply));
    return row;
  }
  return row;
}

/** 海尔设备详情页：属性读数 + 可写属性的开关/模式/数字控制。 */
export function thirdPartyDevicePage(host: ThirdPartyHost, deviceId: string): HTMLElement {
  const page = element('section', 'third-party-device-page');
  const snapshot = host.snapshot();
  const device = snapshot?.devices.find(item => item.id === deviceId);
  const back = element('button', 'third-party-back', '返回第三方智能'); back.type = 'button';
  back.addEventListener('click', () => host.closeDevice());
  if (!device) {
    page.append(back, element('p', 'third-party-empty', '没有找到这台海尔设备，可能已被移除。'));
    return page;
  }
  page.append(
    element('header', 'third-party-device-head',
      back,
      element('div', 'third-party-device-title', element('h2', '', device.name), onlineBadge(device.online), element('span', 'third-party-device-model', device.productName || device.productCode))),
  );
  const failure = host.error() ?? snapshot?.error ?? undefined;
  if (failure) page.append(element('p', 'third-party-error', failure));

  const controls = device.attributes.filter(attribute => ['switch', 'select', 'number', 'button'].includes(attribute.kind));
  const readings = device.attributes.filter(attribute => ['sensor', 'other'].includes(attribute.kind));
  if (controls.length) {
    const box = element('div', 'third-party-section');
    box.append(element('h3', '', '控制'));
    for (const attribute of controls) box.append(controlRow(host, device.id, device.online, attribute));
    page.append(box);
  }
  if (readings.length) {
    const box = element('div', 'third-party-section');
    box.append(element('h3', '', '状态'));
    for (const attribute of readings) {
      box.append(element('div', 'third-party-attr third-party-reading', element('span', 'third-party-attr-label', attribute.desc), element('span', 'third-party-attr-value', haierValueText(attribute))));
    }
    page.append(box);
  }
  if (!controls.length && !readings.length) page.append(element('p', 'third-party-empty', '这台设备暂时没有可显示的属性。'));
  return page;
}

/** 美的美居设备详情页：状态读数 + 开关/模式/温度控制。 */
export function mideaDevicePage(host: MideaHost, deviceId: string): HTMLElement {
  const page = element('section', 'third-party-device-page');
  const snapshot = host.snapshot();
  const device = snapshot?.devices.find(item => item.id === deviceId);
  const back = element('button', 'third-party-back', '返回第三方智能'); back.type = 'button';
  back.addEventListener('click', () => host.closeDevice());
  if (!device) {
    page.append(back, element('p', 'third-party-empty', '没有找到这台美的设备，可能已被移除。'));
    return page;
  }
  const kindText = device.kind ? `美的 · 类型 ${device.kind}` : '美的设备';
  page.append(
    element('header', 'third-party-device-head',
      back,
      element('div', 'third-party-device-title', element('h2', '', device.name), onlineBadge(device.online), element('span', 'third-party-device-model', `${device.model || kindText}${device.host ? ` · ${device.host}` : ''}`))),
  );
  const failure = host.error() ?? snapshot?.error ?? device.error ?? undefined;
  if (failure) page.append(element('p', 'third-party-error', failure));
  if (!device.supported) {
    page.append(element('p', 'third-party-empty', '这台美的设备类型暂未适配控制，只能显示基础信息。'));
  }

  const controls = device.controls.map(mideaToAttribute);
  if (controls.length && device.supported) {
    const box = element('div', 'third-party-section');
    box.append(element('h3', '', '控制'));
    for (const attribute of controls) box.append(controlRow(host, device.id, device.online, attribute));
    page.append(box);
  }
  const readings: {label: string; value: string}[] = [...device.readings];
  if (device.sn8) readings.push({label: '序列号', value: device.sn8});
  if (readings.length) {
    const box = element('div', 'third-party-section');
    box.append(element('h3', '', '状态'));
    for (const reading of readings) {
      box.append(element('div', 'third-party-attr third-party-reading', element('span', 'third-party-attr-label', reading.label), element('span', 'third-party-attr-value', reading.value)));
    }
    page.append(box);
  } else if (!controls.length) {
    page.append(element('p', 'third-party-empty', device.online ? '这台设备暂时没有可显示的属性。' : '设备离线，暂时读不到状态。'));
  }
  return page;
}
