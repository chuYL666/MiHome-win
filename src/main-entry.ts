import {App} from './main';
import {setupDesktopFrame} from './ui/desktop-frame';
import {installDeviceStageDrag} from './ui/device-stage-drag';

setupDesktopFrame();
// 设备页是浮在首页上的卡片，按住标题栏可以把它挪开，露出被挡住的看板。
installDeviceStageDrag(document);
void new App().start();
