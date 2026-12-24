import {haierSwitchOn, haierValueText, type HaierAttribute, type HaierDevice, type HaierSnapshot} from '../haier';
import type {MideaControl, MideaDevice, MideaSnapshot} from '../midea';
import {element} from './dom';
import {icon} from '../icons';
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

/** 卡片上的圆形电源快捷开关，和小米设备卡片右上角的开关一致。 */
function cardPowerSwitch(host: ControlHost, deviceId: string, online: boolean, name: string, on: boolean): HTMLButtonElement {
  const active = on && online;
  const toggle = element('button', `third-party-card-power${active ? ' is-on' : ''}`, icon('power'));
  toggle.type = 'button';
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-checked', String(active));
  toggle.setAttribute('aria-label', `${on ? '关闭' : '打开'}电源`);
  toggle.disabled = !online || host.busy();
  for (const event of ['pointerdown', 'pointerup', 'click', 'dblclick', 'contextmenu', 'keydown'] as const) toggle.addEventListener(event, e => e.stopPropagation());
  toggle.addEventListener('click', () => { void host.control(deviceId, {[name]: !on}); });
  return toggle;
}

function haierPowerAttribute(device: HaierDevice): HaierAttribute | undefined {
  const attrs = device.attributes.filter(attribute => attribute.kind === 'switch');
  return attrs.find(attribute => /电源|开关|power/i.test(`${attribute.name} ${attribute.desc}`)) ?? attrs[0];
}

function mideaPowerControl(device: MideaDevice): MideaControl | undefined {
  if (!device.supported) return undefined;
  const controls = device.controls.filter(control => control.kind === 'switch');
  return controls.find(control => /电源|开关|power/i.test(`${control.name} ${control.label}`)) ?? controls[0];
}

function cardShell(device: { id: string; name: string; online: boolean }, top: HTMLElement, model: string, summary: string, powerOn: boolean, onOpen: () => void): HTMLElement {
  const open = element('button', 'third-party-card-open'); open.type = 'button';
  open.setAttribute('aria-label', `打开 ${device.name}`);
  open.addEventListener('click', onOpen);
  const card = element('article', `third-party-card${device.online ? '' : ' is-offline'}${powerOn ? ' is-power-on' : ''}`, open,
    element('div', 'third-party-card-body',
      top,
      element('span', 'third-party-card-model', model),
      element('span', 'third-party-card-summary', summary)));
  return card;
}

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
    const power = haierPowerAttribute(device);
    const powerOn = !!power && device.online && haierSwitchOn(power.value);
    const top = element('span', 'third-party-card-top', element('strong', 'third-party-card-name', device.name),
      power ? cardPowerSwitch(host, device.id, device.online, power.name, haierSwitchOn(power.value)) : onlineBadge(device.online));
    grid.append(cardShell(device, top, device.productName || device.productCode || '海尔设备', summaryValues(device), powerOn, () => host.openDevice(device.id)));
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
    const power = mideaPowerControl(device);
    const powerOn = !!power && device.online && !!power.on;
    const top = element('span', 'third-party-card-top', element('strong', 'third-party-card-name', device.name),
      power ? cardPowerSwitch(host, device.id, device.online, power.name, !!power.on) : onlineBadge(device.online));
    grid.append(cardShell(device, top, device.model || typeText, device.error && !device.online ? device.error : mideaSummary(device), powerOn, () => host.openDevice(device.id)));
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
    const toggle = element('button', `third-party-switch${on ? ' is-on' : ''}`);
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

/** 海尔设备详情页：把主要功能（电源、温度、预约/定时）做成图形交互，次要读数收进网格卡片。 */
function heroCard(host: ControlHost, deviceId: string, online: boolean, power?: HaierAttribute, currentTemp?: HaierAttribute): HTMLElement {
  const on = power ? haierSwitchOn(power.value) : false;
  const raw = currentTemp ? Number(currentTemp.value) : NaN;
  const showTemp = currentTemp && Number.isFinite(raw);
  const toggle = element('button', `third-party-power${on ? ' is-on' : ''}`, element('span', 'third-party-power-dot'), element('span', 'third-party-power-label', on ? '已开机' : '已关机'));
  toggle.type = 'button'; toggle.setAttribute('role', 'switch'); toggle.setAttribute('aria-checked', String(on));
  toggle.disabled = !online || host.busy();
  if (power) toggle.addEventListener('click', () => { void host.control(deviceId, {[power.name]: !on}); });
  const temp = showTemp
    ? element('div', 'third-party-hero-temp', element('strong', '', String(Math.round(raw))), element('span', '', currentTemp!.desc))
    : element('div', 'third-party-hero-temp', element('strong', '', '--'), element('span', '', '暂无温度'));
  return element('div', 'third-party-hero', temp, toggle);
}

function tempDial(host: ControlHost, deviceId: string, online: boolean, attribute: HaierAttribute): HTMLElement {
  const disabled = !online || host.busy();
  const step = typeof attribute.step === 'number' ? attribute.step : 1;
  const current = Number(attribute.value);
  const value = Number.isFinite(current) ? Math.round(current) : 0;
  const min = typeof attribute.min === 'number' ? attribute.min : value - 20;
  const max = typeof attribute.max === 'number' ? attribute.max : value + 20;
  const minus = element('button', 'third-party-dial-btn', '−'); minus.type = 'button'; minus.disabled = disabled;
  const plus = element('button', 'third-party-dial-btn', '＋'); plus.type = 'button'; plus.disabled = disabled;
  const readout = element('strong', 'third-party-dial-value', String(value));
  const set = (next: number) => { void host.control(deviceId, {[attribute.name]: Math.min(max, Math.max(min, next))}); };
  minus.addEventListener('click', () => set(value - step));
  plus.addEventListener('click', () => set(value + step));
  return element('div', 'third-party-dial',
    element('div', 'third-party-dial-head', element('span', '', attribute.desc)),
    element('div', 'third-party-dial-body', minus, element('div', 'third-party-dial-readout', readout, element('span', '', '°C')), plus),
    element('div', 'third-party-dial-range', element('span', '', `${min}°`), element('span', '', `${max}°`)));
}

function actionChips(host: ControlHost, deviceId: string, online: boolean, attributes: HaierAttribute[]): HTMLElement {
  const disabled = !online || host.busy();
  const box = element('div', 'third-party-chips');
  for (const attribute of attributes) {
    if (attribute.kind === 'button') {
      const chip = element('button', 'third-party-chip', attribute.desc);
      chip.type = 'button'; chip.disabled = disabled;
      chip.addEventListener('click', () => { void host.control(deviceId, {[attribute.name]: attribute.options[0]?.value ?? true}); });
      box.append(chip);
    } else if (attribute.kind === 'select') {
      const current = haierValueText(attribute);
      const chip = element('button', `third-party-chip${attribute.options.length ? ' has-options' : ''}`,
        element('span', 'third-party-chip-label', attribute.desc), element('span', 'third-party-chip-value', current));
      chip.type = 'button'; chip.disabled = disabled;
      chip.addEventListener('click', () => {
        const opts = attribute.options; if (!opts.length) return;
        const idx = opts.findIndex(option => String(option.value) === String(attribute.value));
        const next = opts[(idx + 1) % opts.length];
        void host.control(deviceId, {[attribute.name]: next.value});
      });
      box.append(chip);
    }
  }
  return box;
}

function readingGrid(readings: HaierAttribute[]): HTMLElement {
  const grid = element('div', 'third-party-reading-grid');
  for (const reading of readings) {
    grid.append(element('div', 'third-party-reading-cell',
      element('span', 'third-party-reading-label', reading.desc),
      element('strong', 'third-party-reading-value', haierValueText(reading))));
  }
  return grid;
}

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

  const attrs = device.attributes;
  const key = (a: HaierAttribute) => `${a.name} ${a.desc}`.toLowerCase();
  const isTemp = (a: HaierAttribute) => /温度|水温|temp/.test(key(a));
  const isPower = (a: HaierAttribute) => a.kind === 'switch' && /电源|开关|power/.test(key(a));
  const isSchedule = (a: HaierAttribute) => /预约|定时|时间|schedule|timer/.test(key(a));

  const power = attrs.find(isPower) ?? attrs.find(a => a.kind === 'switch');
  const currentTemp = attrs.find(a => (a.kind === 'sensor' || a.kind === 'other') && isTemp(a) && !a.writable)
    ?? attrs.find(a => (a.kind === 'sensor' || a.kind === 'other') && isTemp(a));
  const targetTemp = attrs.find(a => a.kind === 'number' && isTemp(a) && a.writable)
    ?? attrs.find(a => a.kind === 'number' && isTemp(a));
  const chips = attrs.filter(a => (a.kind === 'button' || a.kind === 'select') && (isSchedule(a) || a.kind === 'button'));
  const otherSwitches = attrs.filter(a => a.kind === 'switch' && a !== power);
  const otherNumbers = attrs.filter(a => a.kind === 'number' && a !== targetTemp);
  const otherReadings = attrs.filter(a => (a.kind === 'sensor' || a.kind === 'other') && a !== currentTemp);

  page.append(heroCard(host, device.id, device.online, power, currentTemp));
  if (targetTemp) page.append(tempDial(host, device.id, device.online, targetTemp));
  if (chips.length) page.append(actionChips(host, device.id, device.online, chips));
  for (const attribute of otherSwitches) page.append(controlRow(host, device.id, device.online, attribute));
  for (const attribute of otherNumbers) page.append(controlRow(host, device.id, device.online, attribute));
  if (otherReadings.length) page.append(readingGrid(otherReadings));
  if (!attrs.length) page.append(element('p', 'third-party-empty', '这台设备暂时没有可显示的属性。'));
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
