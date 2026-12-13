// 房间栏标签预览：只验证「共享设备」标签不再带数量后缀。
import '../src/theme.css';
import '../src/style.css';

const rooms = ['出租屋客厅', '出租屋卧室', '租房厨房', '杨家渡', '共享设备'];
const nav = document.createElement('nav');
nav.className = 'room-tabs';
nav.setAttribute('aria-label', '房间');
for (const name of rooms) {
  const tab = document.createElement('button');
  tab.type = 'button';
  tab.className = `room-tab${name === '共享设备' ? ' active' : ''}`;
  tab.textContent = name;
  nav.append(tab);
}
document.getElementById('app')!.append(nav);
