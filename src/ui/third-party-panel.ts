import {haierSwitchOn, haierValueText, type HaierAttribute, type HaierDevice, type HaierSnapshot} from '../haier';
import type {MideaControl, MideaDevice, MideaSnapshot} from '../midea';
import type {EzvizSnapshot} from '../ezviz';
import type {DiscoveredCamera, LanCameraSnapshot} from '../lan-camera';
import type {DaikinSnapshot, DiscoveredDaikin} from '../daikin';
import type {GreeSnapshot, DiscoveredGree} from '../gree';
import type {TclAcSnapshot, DiscoveredTclAc} from '../tcl-ac';
import type {NarwalSnapshot} from '../narwal';
import type {PanasonicTvSnapshot, PanasonicTvAction} from '../panasonic-tv';
import {element} from './dom';
import {icon, type IconName} from '../icons';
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

export interface LanCameraHost {
  snapshot: () => LanCameraSnapshot | undefined;
  loading: () => boolean;
  busy: () => boolean;
  error: () => string | undefined;
  discovered: () => DiscoveredCamera[];
  save: (input: {name: string; host: string; port: number; username: string; password: string; streamPath: string; vendor: string}) => Promise<void>;
  remove: (id: string) => Promise<void>;
  probe: (id: string) => Promise<void>;
  discover: () => Promise<void>;
}

export interface DaikinHost {
  snapshot: () => DaikinSnapshot | undefined;
  loading: () => boolean;
  busy: () => boolean;
  error: () => string | undefined;
  discovered: () => DiscoveredDaikin[];
  refresh: () => Promise<void>;
  discover: () => Promise<void>;
  add: (host: string, name: string, port?: number) => Promise<void>;
  remove: (id: string) => Promise<void>;
  control: (id: string, patch: {power?: boolean; mode?: string; target?: number}) => Promise<void>;
}

export interface GreeHost {
  snapshot: () => GreeSnapshot | undefined;
  loading: () => boolean;
  busy: () => boolean;
  error: () => string | undefined;
  discovered: () => DiscoveredGree[];
  refresh: () => Promise<void>;
  discover: () => Promise<void>;
  add: (host: string, name: string, port?: number) => Promise<void>;
  remove: (id: string) => Promise<void>;
  control: (id: string, patch: {power?: boolean; mode?: string; target?: number}) => Promise<void>;
}

export interface TclAcHost {
  snapshot: () => TclAcSnapshot | undefined;
  loading: () => boolean;
  busy: () => boolean;
  error: () => string | undefined;
  discovered: () => DiscoveredTclAc[];
  refresh: () => Promise<void>;
  discover: () => Promise<void>;
  add: (host: string, name: string, port?: number) => Promise<void>;
  remove: (id: string) => Promise<void>;
  control: (id: string, patch: {power?: boolean; mode?: string; target?: number}) => Promise<void>;
}

export interface NarwalHost {
  snapshot: () => NarwalSnapshot | undefined;
  loading: () => boolean;
  busy: () => boolean;
  error: () => string | undefined;
  refresh: () => Promise<void>;
  add: (host: string, name: string, port?: number) => Promise<void>;
  remove: (id: string) => Promise<void>;
  control: (id: string, action: 'start' | 'pause' | 'resume' | 'dock' | 'locate' | 'stop') => Promise<void>;
}

export interface PanasonicTvHost {
  snapshot: () => PanasonicTvSnapshot | undefined;
  loading: () => boolean;
  busy: () => boolean;
  error: () => string | undefined;
  refresh: () => Promise<void>;
  add: (host: string, name: string, port?: number) => Promise<void>;
  remove: (id: string) => Promise<void>;
  control: (id: string, action: PanasonicTvAction, value?: number) => Promise<void>;
}

export interface EzvizHost {
  snapshot: () => EzvizSnapshot | undefined;
  loading: () => boolean;
  busy: () => boolean;
  error: () => string | undefined;
  login: (account: string, password: string, code?: string) => Promise<void>;
  sendCode: () => Promise<void>;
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

/** 「第三方智能」房间页：海尔智家 + 美的美居 + 萤石云（放在房间栏末尾，和共享设备并列）。 */
export function thirdPartyRoom(host: ThirdPartyHost, midea?: MideaHost, ezviz?: EzvizHost, lanCamera?: LanCameraHost, daikin?: DaikinHost, gree?: GreeHost, tclAc?: TclAcHost, narwal?: NarwalHost, panasonicTv?: PanasonicTvHost): HTMLElement {
  const room = element('section', 'third-party-room');
  const brands = ['海尔智家', ...(midea ? ['美的美居'] : []), ...(ezviz ? ['萤石 EZVIZ'] : []), ...(lanCamera ? ['萤石/海康局域网摄像头'] : []), ...(daikin ? ['大金空调'] : []), ...(gree ? ['格力空调'] : []), ...(tclAc ? ['TCL 空调'] : []), ...(narwal ? ['云鲸扫地机器人'] : []), ...(panasonicTv ? ['松下电视'] : [])].join('、');
  room.append(
    element('header', 'third-party-heading',
      element('div', 'third-party-heading-text',
        element('h2', '', '第三方智能'),
        element('p', '', `已接入：${brands}。登录对应品牌账号后，设备会显示在这里。`))),
  );
  room.append(haierSection(host));
  if (midea) room.append(mideaSection(midea));
  if (ezviz) room.append(ezvizSection(ezviz));
  if (lanCamera) room.append(lanCameraSection(lanCamera));
  if (daikin) room.append(daikinSection(daikin));
  if (gree) room.append(greeSection(gree));
  if (tclAc) room.append(tclAcSection(tclAc));
  if (narwal) room.append(narwalSection(narwal));
  if (panasonicTv) room.append(panasonicTvSection(panasonicTv));
  return room;
}

/** 登录框默认收起，按品牌记住展开状态，避免重新渲染后又弹开占地方。 */
const expandedLoginForms = new Set<string>();

function loginForm(options: {
  brand: string; dot: string; hint: string; usernamePlaceholder: string; passwordPlaceholder: string;
  busy: boolean; failure?: string; initiallyOpen?: boolean;
  verification?: {label: string; placeholder: string; sendLabel?: string; onSend?: () => void};
  onSubmit: (username: string, password: string, code?: string) => void;
}): HTMLElement {
  const username = document.createElement('input');
  username.type = 'text'; username.autocomplete = 'username'; username.placeholder = options.usernamePlaceholder; username.className = 'third-party-input';
  const password = document.createElement('input');
  password.type = 'password'; password.autocomplete = 'current-password'; password.placeholder = options.passwordPlaceholder; password.className = 'third-party-input';
  let verificationInput: HTMLInputElement | undefined;
  if (options.verification) {
    verificationInput = document.createElement('input');
    verificationInput.type = 'text'; verificationInput.inputMode = 'numeric'; verificationInput.autocomplete = 'one-time-code';
    verificationInput.placeholder = options.verification.placeholder; verificationInput.className = 'third-party-input';
  }
  const submit = element('button', 'button button-primary third-party-submit', options.busy ? '正在登录…' : '登录');
  submit.type = 'submit'; submit.disabled = options.busy;
  const message = element('p', 'third-party-error', options.failure ?? ''); message.hidden = !options.failure;
  const verificationField = options.verification && verificationInput
    ? element('label', 'third-party-field', element('span', '', options.verification.label), verificationInput,
        options.verification.onSend
          ? element('button', 'third-party-link', options.verification.sendLabel ?? '发送验证码')
          : null)
    : null;
  if (verificationField) {
    const send = verificationField.querySelector<HTMLButtonElement>('.third-party-link');
    if (send) {
      send.type = 'button'; send.disabled = options.busy;
      send.addEventListener('click', () => { if (!options.busy) options.verification?.onSend?.(); });
    }
  }
  const form = element('form', 'third-party-login',
    element('p', 'third-party-hint', options.hint),
    element('label', 'third-party-field', element('span', '', '账号'), username),
    element('label', 'third-party-field', element('span', '', '密码'), password),
    verificationField,
    message, submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (options.busy) return;
    options.onSubmit(username.value.trim(), password.value, verificationInput?.value.trim());
  });
  // 初始收起；有登录错误或需要验证码时自动展开，方便直接看到提示。
  const key = options.brand;
  if (options.failure || options.initiallyOpen) expandedLoginForms.add(key);
  const expanded = expandedLoginForms.has(key);
  form.hidden = !expanded;
  const toggle = element('button', 'third-party-login-toggle',
    element('span', `third-party-brand-dot${options.dot ? ` ${options.dot}` : ''}`),
    element('span', 'third-party-login-brand', options.brand),
    element('span', 'third-party-login-action', expanded ? '收起' : '点击登录'),
    icon('chevron'));
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(expanded));
  toggle.setAttribute('aria-controls', `third-party-login-${key}`);
  form.id = `third-party-login-${key}`;
  const fold = element('section', `third-party-login-fold${expanded ? ' is-open' : ''}`, toggle, form);
  toggle.addEventListener('click', () => {
    const next = form.hidden;
    form.hidden = !next;
    fold.classList.toggle('is-open', next);
    toggle.setAttribute('aria-expanded', String(next));
    const action = toggle.querySelector<HTMLElement>('.third-party-login-action');
    if (action) action.textContent = next ? '收起' : '点击登录';
    if (next) { expandedLoginForms.add(key); username.focus({preventScroll: true}); }
    else expandedLoginForms.delete(key);
  });
  return fold;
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

let lanCameraFormOpen = false;

function lanCameraSection(host: LanCameraHost): HTMLElement {
  const section = element('section', 'third-party-provider third-party-lan');
  const snapshot = host.snapshot();
  const state = snapshot ?? {cameras: [], error: null};
  const failure = host.error() ?? state.error ?? undefined;

  const nameInput = document.createElement('input'); nameInput.type = 'text'; nameInput.placeholder = '名称（可选）'; nameInput.className = 'third-party-input';
  const hostInput = document.createElement('input'); hostInput.type = 'text'; hostInput.placeholder = '摄像头 IP（如 192.168.1.64）'; hostInput.className = 'third-party-input';
  const portInput = document.createElement('input'); portInput.type = 'number'; portInput.min = '1'; portInput.max = '65535'; portInput.value = '554'; portInput.placeholder = '554'; portInput.className = 'third-party-input';
  const userInput = document.createElement('input'); userInput.type = 'text'; userInput.autocomplete = 'username'; userInput.placeholder = '摄像头用户名（可选）'; userInput.className = 'third-party-input';
  const passInput = document.createElement('input'); passInput.type = 'password'; passInput.autocomplete = 'current-password'; passInput.placeholder = '摄像头密码（可选）'; passInput.className = 'third-party-input';
  const pathInput = document.createElement('input'); pathInput.type = 'text'; pathInput.value = '/Streaming/Channels/101'; pathInput.placeholder = '/Streaming/Channels/101'; pathInput.className = 'third-party-input';
  const submit = element('button', 'button button-primary third-party-submit', host.busy() ? '正在保存…' : '保存摄像头'); submit.type = 'submit'; submit.disabled = host.busy();
  const form = element('form', 'third-party-login third-party-lan-form',
    element('p', 'third-party-hint', '填写萤石或海康摄像头的局域网 IP、账号密码和 RTSP 码流路径；海康默认路径为 /Streaming/Channels/101。密码只保存在本机。'),
    element('div', 'third-party-lan-fields',
      element('label', 'third-party-field', element('span', '', '名称'), nameInput),
      element('label', 'third-party-field', element('span', '', 'IP / 主机'), hostInput),
      element('label', 'third-party-field', element('span', '', '端口'), portInput),
      element('label', 'third-party-field', element('span', '', '用户名'), userInput),
      element('label', 'third-party-field', element('span', '', '密码'), passInput),
      element('label', 'third-party-field third-party-lan-path', element('span', '', 'RTSP 路径'), pathInput)),
    submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (host.busy()) return;
    const targetHost = hostInput.value.trim();
    if (!targetHost) return;
    lanCameraFormOpen = false;
    void host.save({
      name: nameInput.value.trim(), host: targetHost, port: Number(portInput.value) || 554,
      username: userInput.value.trim(), password: passInput.value, streamPath: pathInput.value.trim(), vendor: 'auto',
    });
  });
  form.hidden = !lanCameraFormOpen;
  const toggle = element('button', 'third-party-login-toggle',
    element('span', 'third-party-brand-dot is-ezviz'),
    element('span', 'third-party-login-brand', '添加萤石 / 海康摄像头'),
    element('span', 'third-party-login-action', lanCameraFormOpen ? '收起' : '点击添加'),
    icon('chevron'));
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(lanCameraFormOpen));
  toggle.setAttribute('aria-controls', 'lan-camera-add-form');
  form.id = 'lan-camera-add-form';
  const fold = element('section', `third-party-login-fold${lanCameraFormOpen ? ' is-open' : ''}`, toggle, form);
  toggle.addEventListener('click', () => {
    const next = form.hidden;
    lanCameraFormOpen = next;
    form.hidden = !next;
    fold.classList.toggle('is-open', next);
    toggle.setAttribute('aria-expanded', String(next));
    const action = toggle.querySelector<HTMLElement>('.third-party-login-action');
    if (action) action.textContent = next ? '收起' : '点击添加';
    if (next) hostInput.focus({preventScroll: true});
  });

  const discoverButton = element('button', 'button button-small button-secondary', host.busy() ? '正在扫描…' : '扫描局域网 ONVIF');
  discoverButton.type = 'button'; discoverButton.disabled = host.busy();
  discoverButton.addEventListener('click', () => { void host.discover(); });
  section.append(
    element('div', 'third-party-lan-head',
      element('div', '', element('h3', 'third-party-lan-title', '局域网摄像头（萤石 / 海康）'),
        element('span', 'third-party-lan-subtitle', 'RTSP / ONVIF · 适用于与电脑在同一局域网的摄像头')),
      discoverButton),
    fold);
  if (failure) section.append(element('p', 'third-party-error', failure));

  const discovered = host.discovered();
  if (discovered.length) {
    const list = element('div', 'third-party-discovered');
    for (const item of discovered) {
      const fill = element('button', 'button button-small button-secondary', '填入'); fill.type = 'button'; fill.disabled = host.busy();
      fill.addEventListener('click', () => {
        hostInput.value = item.host; portInput.value = String(item.port); nameInput.value = item.name;
        lanCameraFormOpen = true; form.hidden = false; fold.classList.add('is-open');
        toggle.setAttribute('aria-expanded', 'true');
        const action = toggle.querySelector<HTMLElement>('.third-party-login-action'); if (action) action.textContent = '收起';
        userInput.focus({preventScroll: true});
      });
      list.append(element('div', 'third-party-discovered-row',
        element('span', 'third-party-discovered-name', item.name || item.host),
        element('span', 'third-party-discovered-address', `${item.host}:${item.port}`), fill));
    }
    section.append(list);
  }

  if (!state.cameras.length) {
    section.append(element('p', 'third-party-empty', host.loading() ? '正在读取局域网摄像头…' : '还没有添加局域网摄像头。'));
    return section;
  }
  const grid = element('div', 'third-party-grid');
  for (const camera of state.cameras) {
    const probe = element('button', 'button button-small button-secondary', host.busy() ? '检测中…' : '检测'); probe.type = 'button'; probe.disabled = host.busy();
    probe.addEventListener('click', () => { void host.probe(camera.id); });
    const remove = element('button', 'button button-small button-quiet', '删除'); remove.type = 'button'; remove.disabled = host.busy();
    remove.addEventListener('click', () => { void host.remove(camera.id); });
    grid.append(element('article', `third-party-card third-party-lan-card${camera.online ? '' : ' is-offline'}`,
      element('div', 'third-party-card-body',
        element('span', 'third-party-card-top', element('strong', 'third-party-card-name', camera.name), onlineBadge(camera.online)),
        element('span', 'third-party-card-model', `${camera.host}:${camera.port}`),
        element('span', 'third-party-card-summary', `${camera.status} · ${camera.streamPath}`),
        element('span', 'third-party-lan-actions', probe, remove))));
  }
  section.append(grid);
  return section;
}

let daikinFormOpen = false;
const daikinModes = ['cool', 'heat', 'auto', 'dry', 'fan'];

function daikinSection(host: DaikinHost): HTMLElement {
  const section = element('section', 'third-party-provider third-party-daikin');
  const snapshot = host.snapshot();
  const state = snapshot ?? {devices: [], error: null};
  const failure = host.error() ?? state.error ?? undefined;

  const hostInput = document.createElement('input'); hostInput.type = 'text'; hostInput.placeholder = '空调 IP（如 192.168.1.50）'; hostInput.className = 'third-party-input';
  const portInput = document.createElement('input'); portInput.type = 'number'; portInput.min = '1'; portInput.max = '65535'; portInput.value = '80'; portInput.placeholder = '80'; portInput.className = 'third-party-input';
  const nameInput = document.createElement('input'); nameInput.type = 'text'; nameInput.placeholder = '名称（可选，如 客厅空调）'; nameInput.className = 'third-party-input';
  const submit = element('button', 'button button-primary third-party-submit', host.busy() ? '正在添加…' : '添加空调'); submit.type = 'submit'; submit.disabled = host.busy();
  const form = element('form', 'third-party-login third-party-daikin-form',
    element('p', 'third-party-hint', '添加与电脑在同一 Wi-Fi 下的大金 Wi-Fi 空调（BRP069 等经典适配器）。直接走局域网 HTTP 接口，不需要大金账号。'),
    element('div', 'third-party-daikin-fields',
      element('label', 'third-party-field', element('span', '', 'IP 地址'), hostInput),
      element('label', 'third-party-field', element('span', '', '端口'), portInput),
      element('label', 'third-party-field third-party-daikin-name', element('span', '', '名称'), nameInput)),
    submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (host.busy()) return;
    const targetHost = hostInput.value.trim();
    if (!targetHost) return;
    daikinFormOpen = false;
    void host.add(targetHost, nameInput.value.trim(), Number(portInput.value) || 80);
  });
  form.hidden = !daikinFormOpen;
  const toggle = element('button', 'third-party-login-toggle',
    element('span', 'third-party-brand-dot is-daikin'),
    element('span', 'third-party-login-brand', '添加大金空调'),
    element('span', 'third-party-login-action', daikinFormOpen ? '收起' : '点击添加'),
    icon('chevron'));
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(daikinFormOpen));
  toggle.setAttribute('aria-controls', 'daikin-add-form');
  form.id = 'daikin-add-form';
  const fold = element('section', `third-party-login-fold${daikinFormOpen ? ' is-open' : ''}`, toggle, form);
  toggle.addEventListener('click', () => {
    const next = form.hidden;
    daikinFormOpen = next;
    form.hidden = !next;
    fold.classList.toggle('is-open', next);
    toggle.setAttribute('aria-expanded', String(next));
    const action = toggle.querySelector<HTMLElement>('.third-party-login-action');
    if (action) action.textContent = next ? '收起' : '点击添加';
    if (next) hostInput.focus({preventScroll: true});
  });

  const scanButton = element('button', 'button button-small button-secondary', host.busy() ? '正在扫描…' : '扫描局域网大金');
  scanButton.type = 'button'; scanButton.disabled = host.busy();
  scanButton.addEventListener('click', () => { void host.discover(); });
  const refreshButton = element('button', 'button button-small button-secondary', '刷新状态');
  refreshButton.type = 'button'; refreshButton.disabled = host.busy();
  refreshButton.addEventListener('click', () => { void host.refresh(); });
  section.append(
    element('div', 'third-party-lan-head',
      element('div', '', element('h3', 'third-party-lan-title', '大金空调（局域网）'),
        element('span', 'third-party-lan-subtitle', '局域网 HTTP 直连 · 需与电脑在同一 Wi-Fi')),
      element('span', 'third-party-lan-actions', refreshButton, scanButton)),
    fold);
  if (failure) section.append(element('p', 'third-party-error', failure));

  const discovered = host.discovered();
  if (discovered.length) {
    const list = element('div', 'third-party-discovered');
    for (const item of discovered) {
      const addButton = element('button', 'button button-small button-primary', host.busy() ? '添加中…' : '添加');
      addButton.type = 'button'; addButton.disabled = host.busy();
      addButton.addEventListener('click', () => { void host.add(item.host, item.name, item.port); });
      list.append(element('div', 'third-party-discovered-row',
        element('span', 'third-party-discovered-name', item.name || '大金空调'),
        element('span', 'third-party-discovered-address', `${item.host}:${item.port}`), addButton));
    }
    section.append(list);
  }

  if (!state.devices.length) {
    section.append(element('p', 'third-party-empty', host.loading() ? '正在读取大金空调…' : '还没有添加大金空调，可点击「扫描局域网大金」自动发现，或手动填写 IP。'));
    return section;
  }
  const grid = element('div', 'third-party-grid');
  for (const device of state.devices) {
    const summary = device.online
      ? `${device.current != null ? `当前 ${device.current.toFixed(1)}℃ · ` : ''}${device.modeLabel || '—'}${device.target != null ? ` · 设定 ${device.target}℃` : ''}`
      : device.error || '离线（请检查空调是否通电并连接 Wi-Fi）';
    const controls = element('span', 'third-party-daikin-controls');
    const power = element('button', `button button-small ${device.power && device.online ? 'button-primary' : 'button-secondary'}`, device.power ? '已开机' : '已关机');
    power.type = 'button'; power.disabled = !device.online || host.busy();
    power.addEventListener('click', () => { void host.control(device.id, {power: !device.power}); });
    const cooler = element('button', 'button button-small button-secondary third-party-round', '−');
    cooler.type = 'button'; cooler.disabled = !device.online || host.busy() || device.target == null;
    cooler.setAttribute('aria-label', '降低温度');
    cooler.addEventListener('click', () => { if (device.target != null) void host.control(device.id, {target: Math.max(10, Math.round(device.target) - 1)}); });
    const warmer = element('button', 'button button-small button-secondary third-party-round', '＋');
    warmer.type = 'button'; warmer.disabled = !device.online || host.busy() || device.target == null;
    warmer.setAttribute('aria-label', '升高温度');
    warmer.addEventListener('click', () => { if (device.target != null) void host.control(device.id, {target: Math.min(32, Math.round(device.target) + 1)}); });
    const modeButton = element('button', 'button button-small button-secondary', `模式：${device.modeLabel || '—'}`);
    modeButton.type = 'button'; modeButton.disabled = !device.online || host.busy();
    modeButton.addEventListener('click', () => {
      const index = daikinModes.indexOf(device.mode);
      const next = daikinModes[(index + 1 + daikinModes.length) % daikinModes.length];
      void host.control(device.id, {mode: next});
    });
    controls.append(power, cooler, element('span', 'third-party-daikin-temp', device.target != null ? `${Math.round(device.target)}℃` : '--'), warmer, modeButton);
    const remove = element('button', 'button button-small button-quiet', '删除'); remove.type = 'button'; remove.disabled = host.busy();
    remove.addEventListener('click', () => { void host.remove(device.id); });
    grid.append(element('article', `third-party-card third-party-lan-card${device.online ? '' : ' is-offline'}`,
      element('div', 'third-party-card-body',
        element('span', 'third-party-card-top', element('strong', 'third-party-card-name', device.name), onlineBadge(device.online)),
        element('span', 'third-party-card-model', `大金空调 · ${device.host}`),
        element('span', 'third-party-card-summary', summary),
        controls,
        element('span', 'third-party-lan-actions', remove))));
  }
  section.append(grid);
  return section;
}


let greeFormOpen = false;
const greeModes = ['cool', 'heat', 'auto', 'dry', 'fan'];

function greeSection(host: GreeHost): HTMLElement {
  const section = element('section', 'third-party-provider third-party-gree');
  const snapshot = host.snapshot();
  const state = snapshot ?? {devices: [], error: null};
  const failure = host.error() ?? state.error ?? undefined;

  const hostInput = document.createElement('input'); hostInput.type = 'text'; hostInput.placeholder = '空调 IP（如 192.168.1.60）'; hostInput.className = 'third-party-input';
  const portInput = document.createElement('input'); portInput.type = 'number'; portInput.min = '1'; portInput.max = '65535'; portInput.value = '7000'; portInput.placeholder = '7000'; portInput.className = 'third-party-input';
  const nameInput = document.createElement('input'); nameInput.type = 'text'; nameInput.placeholder = '名称（可选，如 客厅空调）'; nameInput.className = 'third-party-input';
  const submit = element('button', 'button button-primary third-party-submit', host.busy() ? '正在添加…' : '添加空调'); submit.type = 'submit'; submit.disabled = host.busy();
  const form = element('form', 'third-party-login third-party-daikin-form',
    element('p', 'third-party-hint', '添加与电脑在同一 Wi-Fi 下、已用 Gree+ App 配网的格力 Wi-Fi 空调。直接走局域网 UDP 7000 端口，不需要格力账号。'),
    element('div', 'third-party-daikin-fields',
      element('label', 'third-party-field', element('span', '', 'IP 地址'), hostInput),
      element('label', 'third-party-field', element('span', '', '端口'), portInput),
      element('label', 'third-party-field third-party-daikin-name', element('span', '', '名称'), nameInput)),
    submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (host.busy()) return;
    const targetHost = hostInput.value.trim();
    if (!targetHost) return;
    greeFormOpen = false;
    void host.add(targetHost, nameInput.value.trim(), Number(portInput.value) || 7000);
  });
  form.hidden = !greeFormOpen;
  const toggle = element('button', 'third-party-login-toggle',
    element('span', 'third-party-brand-dot is-gree'),
    element('span', 'third-party-login-brand', '添加格力空调'),
    element('span', 'third-party-login-action', greeFormOpen ? '收起' : '点击添加'),
    icon('chevron'));
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(greeFormOpen));
  toggle.setAttribute('aria-controls', 'gree-add-form');
  form.id = 'gree-add-form';
  const fold = element('section', `third-party-login-fold${greeFormOpen ? ' is-open' : ''}`, toggle, form);
  toggle.addEventListener('click', () => {
    const next = form.hidden;
    greeFormOpen = next;
    form.hidden = !next;
    fold.classList.toggle('is-open', next);
    toggle.setAttribute('aria-expanded', String(next));
    const action = toggle.querySelector<HTMLElement>('.third-party-login-action');
    if (action) action.textContent = next ? '收起' : '点击添加';
    if (next) hostInput.focus({preventScroll: true});
  });

  const scanButton = element('button', 'button button-small button-secondary', host.busy() ? '正在扫描…' : '扫描局域网格力');
  scanButton.type = 'button'; scanButton.disabled = host.busy();
  scanButton.addEventListener('click', () => { void host.discover(); });
  const refreshButton = element('button', 'button button-small button-secondary', '刷新状态');
  refreshButton.type = 'button'; refreshButton.disabled = host.busy();
  refreshButton.addEventListener('click', () => { void host.refresh(); });
  section.append(
    element('div', 'third-party-lan-head',
      element('div', '', element('h3', 'third-party-lan-title', '格力空调（局域网）'),
        element('span', 'third-party-lan-subtitle', '局域网 UDP 7000 直连 · 需与电脑在同一 Wi-Fi')),
      element('span', 'third-party-lan-actions', refreshButton, scanButton)),
    fold);
  if (failure) section.append(element('p', 'third-party-error', failure));

  const discovered = host.discovered();
  if (discovered.length) {
    const list = element('div', 'third-party-discovered');
    for (const item of discovered) {
      const addButton = element('button', 'button button-small button-primary', host.busy() ? '添加中…' : '添加');
      addButton.type = 'button'; addButton.disabled = host.busy();
      addButton.addEventListener('click', () => { void host.add(item.host, item.name, item.port); });
      list.append(element('div', 'third-party-discovered-row',
        element('span', 'third-party-discovered-name', item.model ? `${item.name} · ${item.model}` : item.name || '格力空调'),
        element('span', 'third-party-discovered-address', `${item.host}:${item.port}`), addButton));
    }
    section.append(list);
  }

  if (!state.devices.length) {
    section.append(element('p', 'third-party-empty', host.loading() ? '正在读取格力空调…' : '还没有添加格力空调，可点击「扫描局域网格力」自动发现，或手动填写 IP。'));
    return section;
  }
  const grid = element('div', 'third-party-grid');
  for (const device of state.devices) {
    const summary = device.online
      ? `${device.current != null ? `当前 ${device.current.toFixed(1)}℃ · ` : ''}${device.modeLabel || '—'}${device.target != null ? ` · 设定 ${device.target}℃` : ''}`
      : device.error || '离线（请检查空调是否通电并连接 Wi-Fi）';
    const controls = element('span', 'third-party-daikin-controls');
    const power = element('button', `button button-small ${device.power && device.online ? 'button-primary' : 'button-secondary'}`, device.power ? '已开机' : '已关机');
    power.type = 'button'; power.disabled = !device.online || host.busy();
    power.addEventListener('click', () => { void host.control(device.id, {power: !device.power}); });
    const cooler = element('button', 'button button-small button-secondary third-party-round', '−');
    cooler.type = 'button'; cooler.disabled = !device.online || host.busy() || device.target == null;
    cooler.setAttribute('aria-label', '降低温度');
    cooler.addEventListener('click', () => { if (device.target != null) void host.control(device.id, {target: Math.max(16, Math.round(device.target) - 1)}); });
    const warmer = element('button', 'button button-small button-secondary third-party-round', '＋');
    warmer.type = 'button'; warmer.disabled = !device.online || host.busy() || device.target == null;
    warmer.setAttribute('aria-label', '升高温度');
    warmer.addEventListener('click', () => { if (device.target != null) void host.control(device.id, {target: Math.min(30, Math.round(device.target) + 1)}); });
    const modeButton = element('button', 'button button-small button-secondary', `模式：${device.modeLabel || '—'}`);
    modeButton.type = 'button'; modeButton.disabled = !device.online || host.busy();
    modeButton.addEventListener('click', () => {
      const index = greeModes.indexOf(device.mode);
      const next = greeModes[(index + 1 + greeModes.length) % greeModes.length];
      void host.control(device.id, {mode: next});
    });
    controls.append(power, cooler, element('span', 'third-party-daikin-temp', device.target != null ? `${Math.round(device.target)}℃` : '--'), warmer, modeButton);
    const remove = element('button', 'button button-small button-quiet', '删除'); remove.type = 'button'; remove.disabled = host.busy();
    remove.addEventListener('click', () => { void host.remove(device.id); });
    grid.append(element('article', `third-party-card third-party-lan-card${device.online ? '' : ' is-offline'}`,
      element('div', 'third-party-card-body',
        element('span', 'third-party-card-top', element('strong', 'third-party-card-name', device.name), onlineBadge(device.online)),
        element('span', 'third-party-card-model', `格力空调 · ${device.host}`),
        element('span', 'third-party-card-summary', summary),
        controls,
        element('span', 'third-party-lan-actions', remove))));
  }
  section.append(grid);
  return section;
}

let tclAcFormOpen = false;
const tclAcModes = ['cool', 'heat', 'auto', 'dry', 'fan'];

/** TCL 空调（局域网 UDP 10075 · 传统 XML 协议）。 */
function tclAcSection(host: TclAcHost): HTMLElement {
  const section = element('section', 'third-party-provider third-party-tcl-ac');
  const snapshot = host.snapshot();
  const state = snapshot ?? {devices: [], error: null};
  const failure = host.error() ?? state.error ?? undefined;

  const hostInput = document.createElement('input'); hostInput.type = 'text'; hostInput.placeholder = '空调 IP（如 192.168.1.70）'; hostInput.className = 'third-party-input';
  const portInput = document.createElement('input'); portInput.type = 'number'; portInput.min = '1'; portInput.max = '65535'; portInput.value = '10075'; portInput.placeholder = '10075'; portInput.className = 'third-party-input';
  const nameInput = document.createElement('input'); nameInput.type = 'text'; nameInput.placeholder = '名称（可选，如 客厅空调）'; nameInput.className = 'third-party-input';
  const submit = element('button', 'button button-primary third-party-submit', host.busy() ? '正在添加…' : '添加空调'); submit.type = 'submit'; submit.disabled = host.busy();
  const form = element('form', 'third-party-login third-party-daikin-form',
    element('p', 'third-party-hint', '添加与电脑在同一 Wi-Fi 下的 TCL Wi-Fi 空调（传统 UDP 协议机型，端口 10075/10074）。直接走局域网控制，不需要 TCL 账号；采用 TCL+ 云端专用协议的新机型暂不支持。'),
    element('div', 'third-party-daikin-fields',
      element('label', 'third-party-field', element('span', '', 'IP 地址'), hostInput),
      element('label', 'third-party-field', element('span', '', '端口'), portInput),
      element('label', 'third-party-field third-party-daikin-name', element('span', '', '名称'), nameInput)),
    submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (host.busy()) return;
    const targetHost = hostInput.value.trim();
    if (!targetHost) return;
    tclAcFormOpen = false;
    void host.add(targetHost, nameInput.value.trim(), Number(portInput.value) || 10075);
  });
  form.hidden = !tclAcFormOpen;
  const toggle = element('button', 'third-party-login-toggle',
    element('span', 'third-party-brand-dot is-tcl'),
    element('span', 'third-party-login-brand', '添加 TCL 空调'),
    element('span', 'third-party-login-action', tclAcFormOpen ? '收起' : '点击添加'),
    icon('chevron'));
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(tclAcFormOpen));
  toggle.setAttribute('aria-controls', 'tcl-ac-add-form');
  form.id = 'tcl-ac-add-form';
  const fold = element('section', `third-party-login-fold${tclAcFormOpen ? ' is-open' : ''}`, toggle, form);
  toggle.addEventListener('click', () => {
    const next = form.hidden;
    tclAcFormOpen = next;
    form.hidden = !next;
    fold.classList.toggle('is-open', next);
    toggle.setAttribute('aria-expanded', String(next));
    const action = toggle.querySelector<HTMLElement>('.third-party-login-action');
    if (action) action.textContent = next ? '收起' : '点击添加';
    if (next) hostInput.focus({preventScroll: true});
  });

  const scanButton = element('button', 'button button-small button-secondary', host.busy() ? '正在扫描…' : '扫描局域网 TCL');
  scanButton.type = 'button'; scanButton.disabled = host.busy();
  scanButton.addEventListener('click', () => { void host.discover(); });
  const refreshButton = element('button', 'button button-small button-secondary', '刷新状态');
  refreshButton.type = 'button'; refreshButton.disabled = host.busy();
  refreshButton.addEventListener('click', () => { void host.refresh(); });
  section.append(
    element('div', 'third-party-lan-head',
      element('div', '', element('h3', 'third-party-lan-title', 'TCL 空调（局域网）'),
        element('span', 'third-party-lan-subtitle', '局域网 UDP 10075 直连 · 需与电脑在同一 Wi-Fi')),
      element('span', 'third-party-lan-actions', refreshButton, scanButton)),
    fold);
  if (failure) section.append(element('p', 'third-party-error', failure));

  const discovered = host.discovered();
  if (discovered.length) {
    const list = element('div', 'third-party-discovered');
    for (const item of discovered) {
      const addButton = element('button', 'button button-small button-primary', host.busy() ? '添加中…' : '添加');
      addButton.type = 'button'; addButton.disabled = host.busy();
      addButton.addEventListener('click', () => { void host.add(item.host, item.name, item.port); });
      list.append(element('div', 'third-party-discovered-row',
        element('span', 'third-party-discovered-name', item.name || 'TCL 空调'),
        element('span', 'third-party-discovered-address', `${item.host}:${item.port}`), addButton));
    }
    section.append(list);
  }

  if (!state.devices.length) {
    section.append(element('p', 'third-party-empty', host.loading() ? '正在读取 TCL 空调…' : '还没有添加 TCL 空调，可点击「扫描局域网 TCL」自动发现，或手动填写 IP。'));
    return section;
  }
  const grid = element('div', 'third-party-grid');
  for (const device of state.devices) {
    const summary = device.online
      ? `${device.current != null ? `当前 ${device.current.toFixed(1)}℃ · ` : ''}${device.modeLabel || '—'}${device.target != null ? ` · 设定 ${device.target}℃` : ''}`
      : device.error || '离线（请检查空调是否通电并连接 Wi-Fi）';
    const controls = element('span', 'third-party-daikin-controls');
    const power = element('button', `button button-small ${device.power && device.online ? 'button-primary' : 'button-secondary'}`, device.power ? '已开机' : '已关机');
    power.type = 'button'; power.disabled = !device.online || host.busy();
    power.addEventListener('click', () => { void host.control(device.id, {power: !device.power}); });
    const cooler = element('button', 'button button-small button-secondary third-party-round', '−');
    cooler.type = 'button'; cooler.disabled = !device.online || host.busy() || device.target == null;
    cooler.setAttribute('aria-label', '降低温度');
    cooler.addEventListener('click', () => { if (device.target != null) void host.control(device.id, {target: Math.max(16, Math.round(device.target) - 1)}); });
    const warmer = element('button', 'button button-small button-secondary third-party-round', '＋');
    warmer.type = 'button'; warmer.disabled = !device.online || host.busy() || device.target == null;
    warmer.setAttribute('aria-label', '升高温度');
    warmer.addEventListener('click', () => { if (device.target != null) void host.control(device.id, {target: Math.min(31, Math.round(device.target) + 1)}); });
    const modeButton = element('button', 'button button-small button-secondary', `模式：${device.modeLabel || '—'}`);
    modeButton.type = 'button'; modeButton.disabled = !device.online || host.busy();
    modeButton.addEventListener('click', () => {
      const index = tclAcModes.indexOf(device.mode);
      const next = tclAcModes[(index + 1 + tclAcModes.length) % tclAcModes.length];
      void host.control(device.id, {mode: next});
    });
    controls.append(power, cooler, element('span', 'third-party-daikin-temp', device.target != null ? `${Math.round(device.target)}℃` : '--'), warmer, modeButton);
    const remove = element('button', 'button button-small button-quiet', '删除'); remove.type = 'button'; remove.disabled = host.busy();
    remove.addEventListener('click', () => { void host.remove(device.id); });
    grid.append(element('article', `third-party-card third-party-lan-card${device.online ? '' : ' is-offline'}`,
      element('div', 'third-party-card-body',
        element('span', 'third-party-card-top', element('strong', 'third-party-card-name', device.name), onlineBadge(device.online)),
        element('span', 'third-party-card-model', `TCL 空调 · ${device.host}`),
        element('span', 'third-party-card-summary', summary),
        controls,
        element('span', 'third-party-lan-actions', remove))));
  }
  section.append(grid);
  return section;
}

let narwalFormOpen = false;

/** 云鲸扫地机器人（局域网 WebSocket 9002 · 本地协议）。 */
function narwalSection(host: NarwalHost): HTMLElement {
  const section = element('section', 'third-party-provider third-party-narwal');
  const snapshot = host.snapshot();
  const state = snapshot ?? {devices: [], error: null};
  const failure = host.error() ?? state.error ?? undefined;

  const hostInput = document.createElement('input'); hostInput.type = 'text'; hostInput.placeholder = '机器人 IP（如 192.168.1.80）'; hostInput.className = 'third-party-input';
  const portInput = document.createElement('input'); portInput.type = 'number'; portInput.min = '1'; portInput.max = '65535'; portInput.value = '9002'; portInput.placeholder = '9002'; portInput.className = 'third-party-input';
  const nameInput = document.createElement('input'); nameInput.type = 'text'; nameInput.placeholder = '名称（可选，如 客厅扫地机）'; nameInput.className = 'third-party-input';
  const submit = element('button', 'button button-primary third-party-submit', host.busy() ? '正在添加…' : '添加机器人'); submit.type = 'submit'; submit.disabled = host.busy();
  const form = element('form', 'third-party-login third-party-daikin-form',
    element('p', 'third-party-hint', '添加与电脑在同一 Wi-Fi 下、支持 9002 端口本地协议的云鲸机型（Flow / Flow 2 / Freo Z10 / X10 Pro / Freo 20 / JX 等）。不需要云鲸账号；同一时间只能有一个客户端连接，添加前请先关闭云鲸 App。'),
    element('div', 'third-party-daikin-fields',
      element('label', 'third-party-field', element('span', '', 'IP 地址'), hostInput),
      element('label', 'third-party-field', element('span', '', '端口'), portInput),
      element('label', 'third-party-field third-party-daikin-name', element('span', '', '名称'), nameInput)),
    submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (host.busy()) return;
    const targetHost = hostInput.value.trim();
    if (!targetHost) return;
    narwalFormOpen = false;
    void host.add(targetHost, nameInput.value.trim(), Number(portInput.value) || 9002);
  });
  form.hidden = !narwalFormOpen;
  const toggle = element('button', 'third-party-login-toggle',
    element('span', 'third-party-brand-dot is-narwal'),
    element('span', 'third-party-login-brand', '添加云鲸扫地机器人'),
    element('span', 'third-party-login-action', narwalFormOpen ? '收起' : '点击添加'),
    icon('chevron'));
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(narwalFormOpen));
  toggle.setAttribute('aria-controls', 'narwal-add-form');
  form.id = 'narwal-add-form';
  const fold = element('section', `third-party-login-fold${narwalFormOpen ? ' is-open' : ''}`, toggle, form);
  toggle.addEventListener('click', () => {
    const next = form.hidden;
    narwalFormOpen = next;
    form.hidden = !next;
    fold.classList.toggle('is-open', next);
    toggle.setAttribute('aria-expanded', String(next));
    const action = toggle.querySelector<HTMLElement>('.third-party-login-action');
    if (action) action.textContent = next ? '收起' : '点击添加';
    if (next) hostInput.focus({preventScroll: true});
  });

  const refreshButton = element('button', 'button button-small button-secondary', host.busy() ? '正在读取…' : '刷新状态');
  refreshButton.type = 'button'; refreshButton.disabled = host.busy();
  refreshButton.addEventListener('click', () => { void host.refresh(); });
  section.append(
    element('div', 'third-party-lan-head',
      element('div', '', element('h3', 'third-party-lan-title', '云鲸扫地机器人（局域网）'),
        element('span', 'third-party-lan-subtitle', '局域网 WebSocket 9002 直连 · 需与电脑在同一 Wi-Fi')),
      element('span', 'third-party-lan-actions', refreshButton)),
    fold);
  if (failure) section.append(element('p', 'third-party-error', failure));

  if (!state.devices.length) {
    section.append(element('p', 'third-party-empty', host.loading() ? '正在读取云鲸机器人…' : '还没有添加云鲸扫地机器人，可手动填写机器人 IP。'));
    return section;
  }
  const grid = element('div', 'third-party-grid');
  for (const device of state.devices) {
    const minutes = device.elapsed != null ? `${Math.floor(device.elapsed / 60)} 分 ${device.elapsed % 60} 秒` : '';
    const summary = device.online
      ? `电量 ${device.battery != null ? `${device.battery}%` : '--'} · ${device.stateLabel || '待机'}${device.charging ? ' · 充电中' : ''}${device.area != null && device.area > 0 ? ` · 已扫 ${device.area}㎡` : ''}${minutes ? ` · ${minutes}` : ''}`
      : device.error || '离线（请检查机器人是否通电并连接 Wi-Fi）';
    const controls = element('span', 'third-party-daikin-controls');
    const makeButton = (label: string, action: 'start' | 'pause' | 'resume' | 'dock' | 'locate', primary = false) => {
      const button = element('button', `button button-small ${primary ? 'button-primary' : 'button-secondary'}`, label);
      button.type = 'button'; button.disabled = !device.online || host.busy();
      button.addEventListener('click', () => { void host.control(device.id, action); });
      return button;
    };
    if (device.paused) controls.append(makeButton('继续', 'resume', true));
    else if (device.state === 'cleaning' || device.state === 'mapping') controls.append(makeButton('暂停', 'pause', true));
    else if (device.state === 'docked' || device.state === 'unknown') controls.append(makeButton('开始清扫', 'start', true));
    if (device.state !== 'docked') controls.append(makeButton('回充', 'dock'));
    controls.append(makeButton('定位', 'locate'));
    const remove = element('button', 'button button-small button-quiet', '删除'); remove.type = 'button'; remove.disabled = host.busy();
    remove.addEventListener('click', () => { void host.remove(device.id); });
    grid.append(element('article', `third-party-card third-party-lan-card${device.online ? '' : ' is-offline'}`,
      element('div', 'third-party-card-body',
        element('span', 'third-party-card-top', element('strong', 'third-party-card-name', device.name), onlineBadge(device.online)),
        element('span', 'third-party-card-model', `云鲸扫地机器人 · ${device.host}`),
        element('span', 'third-party-card-summary', summary),
        controls,
        element('span', 'third-party-lan-actions', remove))));
  }
  section.append(grid);
  return section;
}

let panasonicTvFormOpen = false;

/** 松下电视（VIERA · 局域网 55000 SOAP 控制）。 */
function panasonicTvSection(host: PanasonicTvHost): HTMLElement {
  const section = element('section', 'third-party-provider third-party-panasonic-tv');
  const snapshot = host.snapshot();
  const state = snapshot ?? {devices: [], error: null};
  const failure = host.error() ?? state.error ?? undefined;

  const hostInput = document.createElement('input'); hostInput.type = 'text'; hostInput.placeholder = '电视 IP（如 192.168.1.90）'; hostInput.className = 'third-party-input';
  const portInput = document.createElement('input'); portInput.type = 'number'; portInput.min = '1'; portInput.max = '65535'; portInput.value = '55000'; portInput.placeholder = '55000'; portInput.className = 'third-party-input';
  const nameInput = document.createElement('input'); nameInput.type = 'text'; nameInput.placeholder = '名称（可选，如 客厅电视）'; nameInput.className = 'third-party-input';
  const submit = element('button', 'button button-primary third-party-submit', host.busy() ? '正在添加…' : '添加电视'); submit.type = 'submit'; submit.disabled = host.busy();
  const form = element('form', 'third-party-login third-party-daikin-form',
    element('p', 'third-party-hint', '添加与电脑在同一 Wi-Fi 下、已开启电视「远程控制」的松下 VIERA 电视（55000 端口）。不需要松下账号；需要 PIN 配对加密的新款机型暂不支持。'),
    element('div', 'third-party-daikin-fields',
      element('label', 'third-party-field', element('span', '', 'IP 地址'), hostInput),
      element('label', 'third-party-field', element('span', '', '端口'), portInput),
      element('label', 'third-party-field third-party-daikin-name', element('span', '', '名称'), nameInput)),
    submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (host.busy()) return;
    const targetHost = hostInput.value.trim();
    if (!targetHost) return;
    panasonicTvFormOpen = false;
    void host.add(targetHost, nameInput.value.trim(), Number(portInput.value) || 55000);
  });
  form.hidden = !panasonicTvFormOpen;
  const toggle = element('button', 'third-party-login-toggle',
    element('span', 'third-party-brand-dot is-panasonic'),
    element('span', 'third-party-login-brand', '添加松下电视'),
    element('span', 'third-party-login-action', panasonicTvFormOpen ? '收起' : '点击添加'),
    icon('chevron'));
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(panasonicTvFormOpen));
  toggle.setAttribute('aria-controls', 'panasonic-tv-add-form');
  form.id = 'panasonic-tv-add-form';
  const fold = element('section', `third-party-login-fold${panasonicTvFormOpen ? ' is-open' : ''}`, toggle, form);
  toggle.addEventListener('click', () => {
    const next = form.hidden;
    panasonicTvFormOpen = next;
    form.hidden = !next;
    fold.classList.toggle('is-open', next);
    toggle.setAttribute('aria-expanded', String(next));
    const action = toggle.querySelector<HTMLElement>('.third-party-login-action');
    if (action) action.textContent = next ? '收起' : '点击添加';
    if (next) hostInput.focus({preventScroll: true});
  });

  const refreshButton = element('button', 'button button-small button-secondary', host.busy() ? '正在读取…' : '刷新状态');
  refreshButton.type = 'button'; refreshButton.disabled = host.busy();
  refreshButton.addEventListener('click', () => { void host.refresh(); });
  section.append(
    element('div', 'third-party-lan-head',
      element('div', '', element('h3', 'third-party-lan-title', '松下电视（局域网）'),
        element('span', 'third-party-lan-subtitle', '局域网 55000 SOAP 控制 · 需与电脑在同一 Wi-Fi')),
      element('span', 'third-party-lan-actions', refreshButton)),
    fold);
  if (failure) section.append(element('p', 'third-party-error', failure));

  if (!state.devices.length) {
    section.append(element('p', 'third-party-empty', host.loading() ? '正在读取松下电视…' : '还没有添加松下电视，可手动填写电视 IP。'));
    return section;
  }
  const grid = element('div', 'third-party-grid');
  for (const device of state.devices) {
    const summary = device.online
      ? `已开机 · 音量 ${device.volume != null ? `${device.volume}%` : '--'}${device.muted ? '（已静音）' : ''}`
      : device.error || '离线（可能已关机，开机按钮会发送网络唤醒）';
    const controls = element('span', 'third-party-daikin-controls');
    const makeButton = (label: string, action: PanasonicTvAction, primary = false) => {
      const button = element('button', `button button-small ${primary ? 'button-primary' : 'button-secondary'}`, label);
      button.type = 'button'; button.disabled = host.busy() || (!device.online && action !== 'power' && action !== 'on');
      button.addEventListener('click', () => { void host.control(device.id, action); });
      return button;
    };
    controls.append(
      device.online ? makeButton('关机', 'off', true) : makeButton('开机', 'on', true),
      makeButton('音量−', 'volume_down'),
      makeButton('音量＋', 'volume_up'),
      makeButton(device.muted ? '取消静音' : '静音', 'mute'),
      makeButton('主页', 'home'),
      makeButton('返回', 'back'),
      makeButton('信号源', 'input'));
    const remove = element('button', 'button button-small button-quiet', '删除'); remove.type = 'button'; remove.disabled = host.busy();
    remove.addEventListener('click', () => { void host.remove(device.id); });
    grid.append(element('article', `third-party-card third-party-lan-card${device.online ? '' : ' is-offline'}`,
      element('div', 'third-party-card-body',
        element('span', 'third-party-card-top', element('strong', 'third-party-card-name', device.name), onlineBadge(device.online)),
        element('span', 'third-party-card-model', `${device.model || '松下电视'} · ${device.host}`),
        element('span', 'third-party-card-summary', summary),
        controls,
        element('span', 'third-party-lan-actions', remove))));
  }
  section.append(grid);
  return section;
}

function ezvizSection(host: EzvizHost): HTMLElement {
  const section = element('section', 'third-party-provider');
  const snapshot = host.snapshot();
  if (!snapshot && host.loading()) {
    section.append(element('p', 'third-party-loading', '正在读取萤石设备…'));
    return section;
  }
  const state = snapshot ?? {loggedIn: false, account: null, connected: false, error: null, devices: [], codeRequired: false};
  const failure = host.error() ?? state.error ?? undefined;
  if (!state.loggedIn) {
    section.append(loginForm({
      brand: '萤石 EZVIZ', dot: 'is-ezviz', busy: host.busy(), failure,
      usernamePlaceholder: '萤石账号（手机号/邮箱）', passwordPlaceholder: '萤石密码',
      hint: state.codeRequired
        ? '已向账号绑定的手机或设备发送安全验证码，请填写验证码继续登录。'
        : '用萤石云 App 的账号和密码登录。账号只保存在本机；异地摄像头通过萤石云读取状态。',
      initiallyOpen: state.codeRequired,
      verification: state.codeRequired ? {
        label: '验证码', placeholder: '萤石安全验证码', sendLabel: '重新发送验证码',
        onSend: () => { void host.sendCode(); },
      } : undefined,
      onSubmit: (account, password, code) => { void host.login(account, password, code); },
    }));
    return section;
  }
  const gateway = element('span', `third-party-gateway${state.connected ? ' is-online' : ''}`, state.connected ? '已连接萤石云' : '萤石云连接未建立');
  section.append(providerToolbar(`萤石 EZVIZ · ${state.account ?? '已登录'}`, gateway, host.busy(), () => host.refresh(), () => { void host.logout(); }));
  if (failure) section.append(element('p', 'third-party-error', failure));
  if (!state.devices.length) {
    section.append(element('p', 'third-party-empty', host.loading() ? '正在读取萤石设备…' : '萤石账号下暂无设备。'));
    return section;
  }
  const grid = element('div', 'third-party-grid');
  for (const device of state.devices) {
    const top = element('span', 'third-party-card-top', element('strong', 'third-party-card-name', device.name), onlineBadge(device.online));
    const summary = `${device.categoryLabel} · ${device.online ? '在线' : '离线'}`;
    grid.append(cardShell(device, top, device.model || device.firmware || '萤石设备', summary, false, () => host.openDevice(device.id)));
  }
  section.append(grid);
  return section;
}

/** 萤石设备详情页：显示设备身份与云端状态。 */
export function ezvizDevicePage(host: EzvizHost, deviceId: string): HTMLElement {
  const page = element('section', 'third-party-device-page');
  const snapshot = host.snapshot();
  const device = snapshot?.devices.find(item => item.id === deviceId);
  const back = element('button', 'third-party-back', '返回第三方智能'); back.type = 'button';
  back.addEventListener('click', () => host.closeDevice());
  if (!device) {
    page.append(back, element('p', 'third-party-empty', '没有找到这台萤石设备，可能已被移除。'));
    return page;
  }
  page.append(
    element('header', 'third-party-device-head',
      back,
      element('div', 'third-party-device-title', element('h2', '', device.name), onlineBadge(device.online), element('span', 'third-party-device-model', device.model || device.categoryLabel))),
  );
  const failure = host.error() ?? snapshot?.error ?? undefined;
  if (failure) page.append(element('p', 'third-party-error', failure));
  const rows: [string, string][] = [
    ['类型', device.categoryLabel],
    ['型号', device.model || '--'],
    ['序列号', device.id],
    ['在线状态', device.online ? '在线' : '离线'],
    ['固件版本', device.firmware || '--'],
    ['接入方式', '萤石云账号'],
  ];
  const box = element('div', 'third-party-section');
  box.append(element('h3', '', '设备信息'));
  for (const [label, value] of rows) {
    box.append(element('div', 'third-party-attr third-party-reading', element('span', 'third-party-attr-label', label), element('span', 'third-party-attr-value', value)));
  }
  page.append(box);
  return page;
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
  const toggle = element('button', `third-party-power${on ? ' is-on' : ''}`, element('span', 'third-party-power-dot', on ? '开' : '关'));
  toggle.type = 'button'; toggle.setAttribute('role', 'switch'); toggle.setAttribute('aria-checked', String(on));
  toggle.setAttribute('aria-label', on ? '已开机，点击关机' : '已关机，点击开机');
  toggle.disabled = !online || host.busy();
  if (power) toggle.addEventListener('click', () => { void host.control(deviceId, {[power.name]: !on}); });
  const temp = showTemp
    ? element('div', 'third-party-hero-temp', element('strong', '', String(Math.round(raw))), element('span', '', currentTemp!.desc))
    : element('div', 'third-party-hero-temp', element('strong', '', '--'), element('span', '', '暂无温度'));
  return element('div', 'third-party-hero', temp, toggle);
}

function attrKey(a: HaierAttribute): string {
  return `${a.name} ${a.desc}`.toLowerCase();
}

function attrNumber(a: HaierAttribute): number | undefined {
  const raw = typeof a.value === 'number' ? a.value : Number(String(a.value ?? '').trim());
  return Number.isFinite(raw) ? raw : undefined;
}

function attrWritable(a: HaierAttribute): boolean {
  return a.writable && a.kind !== 'sensor';
}

function attrOn(a: HaierAttribute): boolean {
  if (a.kind === 'switch') return haierSwitchOn(a.value);
  const text = haierValueText(a);
  if (/关|停止|关闭|不支持|未开启|否/.test(text)) return false;
  if (/开|启动|开始|开启|是/.test(text)) return true;
  return haierSwitchOn(a.value) || a.options.length >= 2;
}

/** 点击只写属性：布尔取反、多选项轮换、单向按钮发选项值。 */
function toggleAttribute(host: ControlHost, deviceId: string, online: boolean, a: HaierAttribute): void {
  if (!online || host.busy() || !attrWritable(a)) return;
  const opts = a.options;
  if (opts.length >= 2) {
    const idx = opts.findIndex(option => String(option.value) === String(a.value));
    const next = opts[(idx + 1) % opts.length] ?? opts[0];
    void host.control(deviceId, {[a.name]: next.value});
    return;
  }
  if (opts.length === 1) {
    void host.control(deviceId, {[a.name]: opts[0].value});
    return;
  }
  void host.control(deviceId, {[a.name]: !attrOn(a)});
}

function switchControl(host: ControlHost, deviceId: string, online: boolean, a: HaierAttribute): HTMLButtonElement {
  const on = attrOn(a);
  const toggle = element('button', `third-party-switch${on ? ' is-on' : ''}`);
  toggle.type = 'button';
  toggle.setAttribute('role', 'switch');
  toggle.setAttribute('aria-checked', String(on));
  toggle.setAttribute('aria-label', a.desc);
  toggle.disabled = !online || host.busy() || !attrWritable(a);
  toggle.addEventListener('click', () => {
    const opts = a.options;
    if (opts.length === 2) {
      const next = opts.find(option => String(option.value) !== String(a.value)) ?? opts[0];
      void host.control(deviceId, {[a.name]: next.value});
    } else {
      toggleAttribute(host, deviceId, online, a);
    }
  });
  return toggle;
}

function tempDial(host: ControlHost, deviceId: string, online: boolean, attribute: HaierAttribute): HTMLElement {
  const writable = attrWritable(attribute) && online && !host.busy();
  const numeric = attrNumber(attribute);
  const value = numeric !== undefined ? Math.round(numeric) : 0;
  const step = typeof attribute.step === 'number' && attribute.step > 0 ? attribute.step : 1;
  const min = Math.min(typeof attribute.min === 'number' ? attribute.min : 35, value);
  const max = Math.max(typeof attribute.max === 'number' ? attribute.max : 75, value);
  const minus = element('button', 'third-party-dial-btn', '−'); minus.type = 'button'; minus.disabled = !writable || value <= min;
  const plus = element('button', 'third-party-dial-btn', '＋'); plus.type = 'button'; plus.disabled = !writable || value >= max;
  const readout = element('strong', 'third-party-dial-value', String(value));
  const set = (next: number) => { void host.control(deviceId, {[attribute.name]: Math.min(max, Math.max(min, next))}); };
  minus.addEventListener('click', () => set(value - step));
  plus.addEventListener('click', () => set(value + step));
  const pct = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
  const fill = element('div', 'third-party-dial-fill'); fill.style.width = `${pct}%`;
  const hint = attrWritable(attribute) ? '' : ' · 当前仅显示';
  return element('div', `third-party-dial${writable ? '' : ' is-readonly'}`,
    element('div', 'third-party-dial-head', element('span', '', attribute.desc), hint ? element('span', 'third-party-dial-hint', hint.replace(' · ', '')) : null),
    element('div', 'third-party-dial-body', minus, element('div', 'third-party-dial-readout', readout, element('span', '', '°C')), plus),
    element('div', 'third-party-dial-track', fill),
    element('div', 'third-party-dial-range', element('span', '', `${min}°`), element('span', '', `${max}°`)));
}

function stripSuffix(desc: string): string {
  return desc.replace(/预约\d*/g, '').replace(/(功能状态|状态|模式|设定)$/g, '').trim();
}

function featureIcon(a: HaierAttribute): IconName {
  const k = attrKey(a);
  if (/大量用水|剩余热水|水量/.test(k)) return 'droplet';
  if (/抑菌提醒/.test(k)) return 'warning';
  if (/抑菌/.test(k)) return 'shield';
  if (/功率/.test(k)) return 'plug';
  if (/立即加热|速热|循环/.test(k)) return 'refresh';
  if (/保温|加热/.test(k)) return 'sun';
  if (/预约|定时|时间/.test(k)) return 'clock';
  return 'device';
}

function featureLabel(a: HaierAttribute): string {
  const d = a.desc;
  if (/保温.*加热|加热.*保温/.test(d)) return '保温 / 加热';
  if (/立即加热/.test(d)) return '立即加热';
  if (/大量用水/.test(d)) return '大量用水';
  if (/抑菌提醒/.test(d)) return '抑菌提醒';
  if (/抑菌/.test(d)) return '抑菌';
  if (/剩余热水/.test(d)) return '剩余热水';
  if (/功率/.test(d)) return '功率设定';
  return stripSuffix(d) || d;
}

function featureTile(host: ControlHost, device: HaierDevice, a: HaierAttribute): HTMLElement {
  const writable = attrWritable(a) && device.online && !host.busy();
  const interactive = attrWritable(a);
  const label = featureLabel(a);
  const value = haierValueText(a);
  const on = interactive ? attrOn(a) : !/关|停止|不支持|未开启|^0$|^off$|^false$/i.test(value.trim());
  const cls = `third-party-tile${on ? ' is-on' : ''}${interactive ? '' : ' is-static'}`;
  if (!interactive) {
    return element('div', cls,
      element('span', 'third-party-tile-icon', icon(featureIcon(a))),
      element('span', 'third-party-tile-label', label),
      element('strong', 'third-party-tile-value', value));
  }
  const tile = element('button', cls,
    element('span', 'third-party-tile-icon', icon(featureIcon(a))),
    element('span', 'third-party-tile-label', label),
    element('strong', 'third-party-tile-value', value));
  tile.type = 'button';
  tile.disabled = !writable;
  tile.setAttribute('aria-label', `${label} ${value}`);
  tile.addEventListener('click', () => toggleAttribute(host, device.id, device.online, a));
  return tile;
}

function reserveTimeField(host: ControlHost, device: HaierDevice, a: HaierAttribute, unit: string): HTMLElement {
  const writable = attrWritable(a) && device.online && !host.busy();
  const n = attrNumber(a);
  const value = n !== undefined ? Math.round(n) : 0;
  const min = typeof a.min === 'number' ? a.min : 0;
  const max = typeof a.max === 'number' ? a.max : (unit === '分钟' ? 59 : 23);
  const minus = element('button', 'third-party-time-btn', '−'); minus.type = 'button'; minus.disabled = !writable;
  const plus = element('button', 'third-party-time-btn', '＋'); plus.type = 'button'; plus.disabled = !writable;
  minus.addEventListener('click', () => { void host.control(device.id, {[a.name]: value <= min ? max : value - 1}); });
  plus.addEventListener('click', () => { void host.control(device.id, {[a.name]: value >= max ? min : value + 1}); });
  const row = element('div', 'third-party-time-row');
  if (writable) row.append(minus);
  row.append(element('strong', 'third-party-time-value', String(value).padStart(2, '0')));
  if (writable) row.append(plus);
  return element('div', 'third-party-time-field',
    element('span', 'third-party-time-unit', unit),
    row);
}

const staticPill = (label: string, value: string): HTMLElement =>
  element('span', 'third-party-pill', element('span', 'third-party-pill-label', label), element('strong', 'third-party-pill-value', value));

function reservationCard(host: ControlHost, device: HaierDevice, attrs: HaierAttribute[]): HTMLElement {
  const online = device.online;
  const find = (re: RegExp) => attrs.find(a => re.test(attrKey(a)));
  const hour = find(/小时/);
  const minute = find(/分钟/);
  const enable = attrs.find(a => /启停|预约.*开关|reserve.*switch|reservation.*switch/i.test(attrKey(a)))
    ?? attrs.find(a => a.kind === 'switch' || a.kind === 'button');
  const cycle = find(/循环/);
  const resvTemps = attrs.filter(a => /温度/.test(attrKey(a)));
  const setTime = attrs.find(a => /设定时间|设置时间/.test(attrKey(a)) && !/小时|分钟/.test(attrKey(a)));
  const claimed = new Set<HaierAttribute>([hour, minute, enable, cycle, setTime, ...resvTemps].filter((x): x is HaierAttribute => !!x));
  const extras = attrs.filter(a => !claimed.has(a));

  const card = element('section', 'third-party-reserve');
  const head = element('div', 'third-party-reserve-head',
    element('span', 'third-party-reserve-title', icon('clock'), element('span', '', '预约用水')));
  if (enable) {
    const on = attrOn(enable);
    head.append(element('span', 'third-party-reserve-toggle',
      element('span', `third-party-reserve-state${on ? ' is-on' : ''}`, haierValueText(enable)),
      switchControl(host, device.id, online, enable)));
  }
  card.append(head);

  if (hour || minute) {
    const time = element('div', 'third-party-reserve-time');
    if (hour) time.append(reserveTimeField(host, device, hour, '小时'));
    if (hour && minute) time.append(element('span', 'third-party-time-colon', ':'));
    if (minute) time.append(reserveTimeField(host, device, minute, '分钟'));
    card.append(time);
  }

  const meta = element('div', 'third-party-reserve-meta');
  if (cycle) {
    const label = stripSuffix(cycle.desc) || '循环';
    const value = haierValueText(cycle);
    if (attrWritable(cycle)) {
      const chip = element('button', 'third-party-pill is-clickable', element('span', 'third-party-pill-label', label), element('strong', 'third-party-pill-value', value));
      chip.type = 'button'; chip.disabled = !online || host.busy();
      chip.addEventListener('click', () => toggleAttribute(host, device.id, online, cycle));
      meta.append(chip);
    } else meta.append(staticPill(label, value));
  }
  for (const temp of resvTemps) {
    const n = attrNumber(temp);
    meta.append(staticPill(`预约${stripSuffix(temp.desc).replace(/^预约/, '') || '温度'}`, n !== undefined ? `${Math.round(n)}°C` : haierValueText(temp)));
  }
  if (setTime) meta.append(staticPill('设定时间', haierValueText(setTime)));
  for (const extra of extras) meta.append(staticPill(extra.desc, haierValueText(extra)));
  if (meta.childElementCount) card.append(meta);
  return card;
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
  const isTemp = (a: HaierAttribute) => /温度|水温|temp/.test(attrKey(a));
  const isSchedule = (a: HaierAttribute) => /预约|定时|设定时间|schedule|timer/.test(attrKey(a));
  const isHidden = (a: HaierAttribute) => /是否支持|是否.*支持|support/i.test(attrKey(a));

  const power = haierPowerAttribute(device);
  const currentTemp = attrs.find(a => !attrWritable(a) && isTemp(a) && !isSchedule(a) && /当前|水温/.test(attrKey(a)))
    ?? attrs.find(a => !attrWritable(a) && isTemp(a) && !isSchedule(a) && /当前温度|当前水温/.test(a.desc))
    ?? attrs.find(a => (a.kind === 'sensor' || a.kind === 'other') && !a.writable && isTemp(a) && !isSchedule(a));
  const tempCandidates = attrs.filter(a => a !== currentTemp && a !== power && isTemp(a) && !isSchedule(a));
  const targetTemp = tempCandidates.find(a => attrWritable(a) && /目标温度|洗浴温度|设定温度|目标水温/.test(attrKey(a)) && attrNumber(a) !== undefined)
    ?? tempCandidates.find(a => /目标温度|洗浴温度|设定温度|目标水温/.test(attrKey(a)) && attrNumber(a) !== undefined)
    ?? tempCandidates.find(a => attrWritable(a) && attrNumber(a) !== undefined);

  const reservationAttrs = attrs.filter(a => a !== power && a !== currentTemp && a !== targetTemp && !isHidden(a) && isSchedule(a));
  const claimed = new Set<HaierAttribute>([power, currentTemp, targetTemp, ...reservationAttrs].filter((x): x is HaierAttribute => !!x));
  // 「立即加热 / 剩余热水 / 抑菌提醒」信息重复且不可靠，详情页直接不展示（也不落到下方读数网格）。
  const isRemovedFeature = (a: HaierAttribute) => /立即加热|剩余热水|抑菌提醒/.test(`${a.desc} ${a.name}`);
  const removedFeatures = attrs.filter(isRemovedFeature);
  const featureAttrs = attrs.filter(a => !claimed.has(a) && !isHidden(a) && !isRemovedFeature(a));
  const used = new Set<HaierAttribute>([...claimed, ...featureAttrs, ...removedFeatures]);

  page.append(heroCard(host, device.id, device.online, power, currentTemp));
  if (targetTemp) page.append(tempDial(host, device.id, device.online, targetTemp));
  if (reservationAttrs.length) page.append(reservationCard(host, device, reservationAttrs));
  if (featureAttrs.length) {
    const tiles = element('div', 'third-party-tiles');
    for (const attribute of featureAttrs) tiles.append(featureTile(host, device, attribute));
    page.append(element('section', 'third-party-block',
      element('h3', 'third-party-block-title', '模式与功能'),
      tiles));
  }
  const leftover = attrs.filter(a => !used.has(a) && !isHidden(a));
  if (leftover.length) page.append(readingGrid(leftover));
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
