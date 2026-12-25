import {dropdownMenu,hasOpenDropdown} from './ui/dropdown';
import {propertyEditorInput} from './ui/property-editor';
import {backgroundWork,ResourceRevisions,setVisualWorkPaused,type ResourceState} from './background-work';
import {preferredHome,rememberHome} from './home-selection';
import {listenResourceState} from './resource-events';
import {IdentityIndex} from './identity-index';
import {notice,type Notice} from './ui/notice';
import {curtainView} from './ui/curtain-view';
import {deviceCardView} from './ui/device-card-view';
import {monitorCardView,MONITOR_CARD_ID} from './ui/monitor-card';
import {updateCardControls} from './ui/card-controls';
import {CardControlSession} from './card-control-session';
import {SwitchGroupSession} from './switch-group-session';
import {confirmGroupCaption,projectCardStatus,retainConfirmedStatus} from './home-card-display';
import type {DisplayIntent} from './local-display-intent';
import type {UiSubmission,UiReadbackFailure} from './ui-control-events';
import type {CardControlResult} from './types';
import {desktopWidgets,WidgetRevisions,externalIntentSupersedes,type WidgetSupport,type WidgetView} from './desktop-widgets';
import {deviceArtwork as renderDeviceArtwork} from './ui/device-artwork';
import {deviceUnavailableContent,deviceUnavailablePage} from './ui/device-unavailable';
import * as sharedDeviceViews from './ui/device-presenters';
import {monitorEligible} from './monitor';
import {MonitorCatalogController} from './monitor-catalog';
import {HouseholdDevicesController,sharedMembers,type HouseholdDevices} from './household-devices';import {sharedDevicesError,type SharedDeviceEntry} from './ui/shared-devices';
import {ApplicationSettingsController} from './ui/application-settings';
import {openWidgetGallery} from './ui/widget-gallery';
import {showAppUpdateResult} from './ui/app-update-result';
import {showUpdateAvailable} from './ui/app-update-available';
import {showToast} from './ui/toast';
import {isTauri,invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import {emit} from '@tauri-apps/api/event';
import {adoptFullscreen} from './desktop-fullscreen';

/** 「在线设备」清单里的勾选：同时决定首页设备图标卡片与九宫格摄像头显示哪一类。 */
import {deviceVisible,readDeviceStatusFilter,writeDeviceStatusFilter,type DeviceStatusFilter} from './device-status-filter';
import {dismissOnBackdrop} from './ui/dialog-dismiss';
import {deviceSurfaces} from './ui/device-surfaces';
import type {CameraPlayer} from './camera-page';
import {cameraPageEligible} from './camera-eligibility';
import {cameraCareSupported} from './camera-profiles';
import {CameraAlertCenter,cameraAlertSeenKey,cameraAlertsKey,cameraAlertSwitchOn,readCameraAlertDuration,writeCameraAlertDuration,readCameraAlertSwitches,writeCameraAlertSeen,writeCameraAlertSwitches,type CameraAlertDuration,type CameraAlertSeen,type CameraAlertSwitches,type CameraAlertTarget} from './camera-alerts';
import {clearCameraAlertWatcher,configureCameraAlertWatcher,listenCameraAlertClicks,notifyCameraAlert} from './camera-notify';
import {ApplianceAlertCenter,applianceAlertsKey,applianceAlertSupported,readApplianceAlertSwitches,writeApplianceAlertSwitches,type ApplianceAlertSwitches,type ApplianceAlertTarget} from './appliance-alerts';
import {listenApplianceAlertClicks,notifyApplianceAlert} from './appliance-notify';
import {loginPage} from './ui/login-page';
import {IrRemoteState,isIrRemote} from './ir-remote';
import {irRemotePage} from './ui/ir-remote-page';
import {televisionPage} from './ui/television-page';
import {televisionPageEligible,type TelevisionCommand} from './television';
import {SpecVacuumState,VacuumState,vacuumModel} from './vacuum';
import {specVacuumMapEligible,vacuumPageEligible} from './vacuum-spec';
import {vacuumPage} from './ui/vacuum-page';
import {CurtainMotion} from './curtain-motion';
import {dailyActionLabel,dailyPanel,desktopActionShortcut} from './daily-scope';
import { capabilityCategory,resolveDeviceCapabilities,hasCapabilityCategory,validChoices } from './device-capabilities';
import { renderCategoryPage } from './ui/category-page';
import {speakerPage} from './ui/speaker-page';
import {mountMusicPanel} from './ui/music-panel';
import {titlebarIcon} from './ui/titlebar-icon';
import {haierLogin as haierLoginApi,haierLogout as haierLogoutApi,haierRefresh as haierRefreshApi,haierSet as haierSetApi,haierSnapshot as haierSnapshotApi,listenHaierChanged,type HaierSnapshot} from './haier';
import {thirdPartyRoom,thirdPartyDevicePage,mideaDevicePage,ezvizDevicePage} from './ui/third-party-panel';
import {lanCameraDiscover as lanCameraDiscoverApi,lanCameraProbe as lanCameraProbeApi,lanCameraRemove as lanCameraRemoveApi,lanCameraSave as lanCameraSaveApi,lanCameraSnapshot as lanCameraSnapshotApi,listenLanCameraChanged,type DiscoveredCamera,type LanCameraSnapshot} from './lan-camera';
import {daikinAdd as daikinAddApi,daikinControl as daikinControlApi,daikinDiscover as daikinDiscoverApi,daikinRefresh as daikinRefreshApi,daikinRemove as daikinRemoveApi,daikinSnapshot as daikinSnapshotApi,listenDaikinChanged,type DaikinSnapshot,type DiscoveredDaikin} from './daikin';
import {greeAdd as greeAddApi,greeControl as greeControlApi,greeDiscover as greeDiscoverApi,greeRefresh as greeRefreshApi,greeRemove as greeRemoveApi,greeSnapshot as greeSnapshotApi,listenGreeChanged,type GreeSnapshot,type DiscoveredGree} from './gree';
import {tclAcAdd as tclAcAddApi,tclAcControl as tclAcControlApi,tclAcDiscover as tclAcDiscoverApi,tclAcRefresh as tclAcRefreshApi,tclAcRemove as tclAcRemoveApi,tclAcSnapshot as tclAcSnapshotApi,listenTclAcChanged,type TclAcSnapshot,type DiscoveredTclAc} from './tcl-ac';
import {narwalAdd as narwalAddApi,narwalControl as narwalControlApi,narwalRefresh as narwalRefreshApi,narwalRemove as narwalRemoveApi,narwalSnapshot as narwalSnapshotApi,listenNarwalChanged,type NarwalSnapshot} from './narwal';
import {panasonicTvAdd as panasonicTvAddApi,panasonicTvControl as panasonicTvControlApi,panasonicTvRefresh as panasonicTvRefreshApi,panasonicTvRemove as panasonicTvRemoveApi,panasonicTvSnapshot as panasonicTvSnapshotApi,listenPanasonicTvChanged,type PanasonicTvSnapshot,type PanasonicTvAction} from './panasonic-tv';
import {ezvizLogin as ezvizLoginApi,ezvizLogout as ezvizLogoutApi,ezvizRefresh as ezvizRefreshApi,ezvizSendCode as ezvizSendCodeApi,ezvizSnapshot as ezvizSnapshotApi,listenEzvizChanged,type EzvizSnapshot} from './ezviz';
import {mideaLogin as mideaLoginApi,mideaLogout as mideaLogoutApi,mideaRefresh as mideaRefreshApi,mideaSet as mideaSetApi,mideaSnapshot as mideaSnapshotApi,listenMideaChanged,type MideaSnapshot} from './midea';
import {audioBindings,audioDetailEligible,playbackBinding,speakerMetadataSupported,speakerPlayback,speakerStatusLabel,SpeakerState,type SpeakerPlayer,type SpeakerLyrics} from './speaker';
import {BathHeaterState,bathHeaterModel} from './bath-heater';
import {bathHeaterPage} from './ui/bath-heater-page';
import {bathroomBattery,bathroomCategory,bathroomTemperature,type BathroomCommand} from './bathroom';
import {bathroomHeatingPage,standardBathHeaterPage,toiletPage} from './ui/bathroom-page';
import {CeilingFanState,ceilingFanModel} from './ceiling-fan';
import {FryerState,fryerModel,type FryerView} from './fryer';
import {fryerPage} from './ui/fryer-page';
import {ceilingFanPage,standardCeilingFanPage} from './ui/ceiling-fan-page';
import {DoorbellState,isCloudDoorbell,doorbellBattery} from './doorbell';
import {doorbellPage} from './ui/doorbell-page';
import type {DoorbellPlayer} from './doorbell-player';
import {DevicePresentationRoute,dedicatedPage,presentationReady,washerPageEligible,PRESENTATION_VERSION} from './device-presentation-route';
import {devicePropertyLabel} from './device-labels';
import './style.css';
import './login.css';
import './theme.css';
import './ui/quiet-feedback.css';
import { api } from './api';
import { PropertyOperations,type PropertyReply } from './property-operations';
import {cardActive,cardCaption,cardDisplay,cardReportedIntent,deviceCardWorking} from './home-cards';
import {appendPoint,cardPowerText,cardPowerWatts,climateCandidate,collectMetrics,dashboardCardList,dashboardSection,loadPoints,mergeHistory,type DashboardCard,type DashboardEnergy,type DashboardPoint,type DashboardWater} from './dashboard';
import {RouterState,routerPageEligible,routerRateText} from './router';
import {routerPage} from './ui/router-page';
import {updateHomeShortcut} from './ui/home-shortcut';
import type {HomeCardEntry,HomeCardIntent,HomeCardReport} from './types';
import { icon, officialIcon, type IconName } from './icons';
import { orderedRooms, visibleHomeDevices } from './home-order';
import {clockText,dateText,greetingWord} from './greeting';
import {lunarText} from './lunar';
import { cardSizeForRoom, localDevices, mergeVisibleOrder, PreferenceOperations, type PreferenceChange } from './local-preferences';
import {settingsPage,createSettingsViewState,captureSettingsView,restoreSettingsView} from './ui/settings-page';
import { washerPage, type WasherView } from './ui/washer-page';
import {WasherCommands} from './washer-commands';
import {WasherRuntimeCommands,washerHomeStatus,washerProgramsLocked,washerRuntimeHasDetail,type WasherRuntimeControl} from './washer-runtime';
import {washerRuntimePage} from './ui/washer-runtime-page';
import { changeWasherDraft, isDryerPanel, newWasherDraft, washerDrums, washerProgramCatalog, type WasherConfigReport, type WasherDraft, type WasherProgram } from './washer';
import { DeviceDrag } from './ui/device-drag';
import {DeviceOpening} from './device-opening';
import { CardPress } from './ui/card-press';
import { sizeDeviceGrid } from './ui/device-grid';
import {cardSizeMenu,cardMenuKeys,showLargeCardChoice} from './ui/card-size-menu';
import type {CardSize} from './card-size';
import { bindScrollStrip } from './ui/scroll-strip';
import {PurifierCommands,newPurifierView,type PurifierView} from './purifier';
import {purifierPage} from './ui/purifier-page';
import {scalePage} from './ui/scale-page';
import {toothbrushPage} from './ui/toothbrush-page';
import {ScaleHistoryState} from './scale-history';
import {HealthDataState} from './health-data';
import {purifierSettingsPage} from './ui/purifier-settings-page';
import {PurifierOptions} from './purifier-options';
import {purifierGuidePage} from './ui/purifier-guide';
import {AirerCommands,airerModel,airerProfile,airerStatus,airerNight,type AirerView} from './airer';
import {airerPage,standardAirerPage} from './ui/airer-page';
import {airerPageEligible} from './airer-spec';
import {SpecAirerCommands} from './airer-spec-commands';
import {batteryOnlyCleaner,cleanerBattery,currentCleanerBattery} from './cleaner-battery';
import {securityCategory,securityReadings} from './security-readings';
import {sensorDetailCategory,sensorDetailReadings} from './sensor-presentation';
import {FridgeCommands,fridgeModel,fridgeProfile,fridgeCurrent} from './fridge';
import {fridgePage,standardFridgePage} from './ui/fridge-page';
import {applianceDetailCategory,bluetoothOnlyDetail,cardSwitchPower,matchingPanel,simpleLivingDetail,unavailableApplianceDetail} from './appliance-details';
import {curtainBindings,curtainExplicitlyPaused,curtainFeedback,curtainJourney,curtainMotorMeaning,curtainOpeningChoices,curtainOpeningLabels,curtainStatus} from './curtain-detail';
import {clothesDryerPower} from './living-details';
import {livingDetailPage} from './ui/living-detail-page';
import {cookingCategory,cookingCommandAllowed,cookingPanel,fryerStyleCategory,type CookingCommand,type CookingView} from './cooking';
import {cookingPage,type CookingEditor} from './ui/cooking-page';
import {waterHeatingPage} from './ui/water-heating-page';
import {hoodPage,kitchenCyclePage,type KitchenCycleView} from './ui/kitchen-page';
import {kitchenCycleBindings,kitchenFanBindings} from './kitchen-controls';
import {ReportOperations,panelDisplay,panelReadback} from './report-operations';
import {dispenserPage,dispenserTemperaturePage} from './ui/dispenser-page';
import {DispenserCommands,dispenserModel,dispenserProfile,type DispenserView} from './dispenser';
import {DispenserReminders,type ReminderView} from './dispenser-reminders';
import {dispenserRemindersPage} from './ui/dispenser-reminders-page';
import {DispenserSelfCheck} from './dispenser-selfcheck';
import {dispenserSelfCheckPage} from './ui/dispenser-selfcheck-page';
import {DispenserSterilization,sterilizationState} from './dispenser-sterilization';
import {dispenserSterilizationPage} from './ui/dispenser-sterilization-page';
import {isPurifierSetting,purifierSetting} from './purifier-settings';
import { dateKey } from './history';
import { coercePropertyInput, displayValue, isSessionError, missingReadingText, normalizeError, reportedValueText, sameContext, writeUnsupportedReason } from './logic';
import { booleanValue, climateBindings, controlReason, findProperty, isReadableValue, numericValue, hasObservedDeviceLayout, miotCategory, panelLayout, propertyReading, splitChildren } from './panel-layout';
import {airPurifierBindings,environmentCategory,fanDetailBindings,simpleClimateBindings,simpleClimateCategory} from './environment-controls';
import {HomeScenesState} from './home-scenes';
import {HomeScenesView,sceneShortcuts,sizeSceneShortcuts} from './ui/home-scenes-page';
import {visibleSceneShortcuts,addSceneShortcuts,removeSceneShortcuts,type SceneShortcutLayout} from './scene-shortcut-preferences';
import {sceneShortcutPicker,updateSceneShortcutPicker} from './ui/scene-shortcut-picker';
import type { Action, AppError, Device, DeviceContext, DevicePanel, Home, HomeSnapshot, Json, Property, QrView, Service, SessionView, SensorHistory } from './types';

import { button, element } from './ui/dom';
import {enter,leave} from './ui/motion';
import { deviceLoading } from './ui/device-loading';
import { preserveDeviceArtwork } from './ui/preserve-device-artwork';
import {type LightColorTab} from './light-color';
import {lightChannelBindings,lightingCategory} from './light-bindings';
import type {AccountProfile} from './types';
import { renderControl, type ControlNode } from './ui/controls';
import { compilePanelDocument as compileFullPanelDocument, type ComponentNode, type DeviceUiResources, type PanelDocument } from './ui-schema';
import { renderPanelDocument } from './ui/schema-renderer';
import type { PanelLayout } from './panel-layout';
import { disposeHistoryCharts } from './ui/history-chart';
import {setCurveMotionScope} from './ui/curve-motion';
import { energySupported } from './energy';
import { powerReading } from './ui/energy-page';
import type { EnergyReport,EnergySelection } from './types';
import {pickAccount,type UtilityState} from './grid';
type LoginState = 'idle' | 'loading' | 'ready' | 'expired' | 'error';
interface CardArrangement { sizes:Record<string,CardSize>; homeId: string; generation: number; roomId: string; orderRoom:string; original: string[]; order: string[]; all: string[]; selected: Set<string>; sceneOriginal:string[];sceneOrder:string[];sceneHidden:string[];sceneSelected:Set<string> }

function loading(label: string): HTMLElement {
  return deviceLoading(element('span','device-artwork',icon('device')),label,true);
}


function emptyState(title: string, message: string, iconName: IconName | null = 'device'): HTMLElement {
  return element('div', 'empty-state', iconName ? element('div', 'empty-icon', icon(iconName)) : null, element('h3', '', title), element('p', '', message));
}

const regions: [string, string][] = [
  ['cn', '中国大陆'], ['de', '欧洲'], ['us', '美国'], ['ru', '俄罗斯'],
  ['tw', '中国台湾'], ['sg', '新加坡'], ['in', '印度'], ['i2', '印度（i2）'],
];

const compilePanelDocument=(options:Parameters<typeof compileFullPanelDocument>[0])=>compileFullPanelDocument({...options,panel:dailyPanel(options.panel)});

interface CardPresentationState {scope:string;sessions:Map<string,CardControlSession>;observed:Set<HTMLElement>;visible:Set<HTMLElement>;observer?:IntersectionObserver;timer?:ReturnType<typeof setTimeout>;requestKey:string;pending:boolean;again:boolean}
export class App {
  private readonly transport = api;
  private readonly root = document.querySelector<HTMLDivElement>('#app')!;

  constructor() {
    const washerReadVersions=new WeakMap<DevicePanel,number>();
    const submitPanelControl=<T>(context:DeviceContext,send:()=>Promise<T>):Promise<T>=>{
      const epoch=this.panelEpoch,queuedAt=Date.now();
      return this.serializeDevice(context.did,()=>{
        if(epoch!==this.panelEpoch||!sameContext(context,this.context))throw {kind:'staleContext',message:''};
        if(Date.now()-queuedAt>=30000)throw {kind:'timeout',message:''};
        return send();
      });
    };
    this.cooking=new ReportOperations<DevicePanel,CookingCommand>({
      read:context=>this.transport.devicePanel(context),
      send:async(context,_panel,command)=>{
        const {action,inputs}=command;
        const result=await submitPanelControl(context,()=>this.transport.runAction(context,action.siid,action.aiid,inputs));
        return{report:result.panel,confirmed:result.verified};
      },
      validate:(panel,context)=>{if(panel.did!==context.did||panel.model!==this.currentDevice()?.model||!cookingCategory(panel.specType))throw {kind:'protocol',message:''};},
      accepted:(context,panel)=>{
        if(sameContext(context,this.context)&&this.cookingView&&'mode' in this.cookingView&&
          cookingPanel(panel)?.active&&this.cooking.intents.some(command=>command.kind==='start'||command.kind==='reserve'))this.cookingView={task:true};
      },
      key:()=> 'cooking',
      project:panel=>panel,
      allowed:cookingCommandAllowed,
      verifyRead:panel=>cookingPanel(panel)?.phase!==undefined,
      matches:(panel,command)=>{
        const phase=cookingPanel(panel)?.phase;
        return command.kind==='reserve'?phase==='scheduled':command.kind==='stop'?phase==='ready':command.kind==='resume'?phase==='cooking':command.kind==='pause'?phase==='paused':
          phase==='cooking'||phase==='warming'||phase==='scheduled';
      },
      interval:5000,
    },()=>{if(this.context&&!this.cookingEditor.picker&&!this.cookingEditor.confirmStop&&!this.cookingEditor.reservation)this.render(true);},error=>this.handleSessionError(error));
    this.washerRuntimeCommands = new WasherRuntimeCommands({
      action:(context,siid,aiid,inputs,intent)=>submitPanelControl(context,()=>this.transport.runAction(context,siid,aiid,inputs,intent)),
      write:(context,siid,piid,value)=>submitPanelControl(context,()=>this.transport.setProperty(context,siid,piid,value)),
      read:async (context,expected,intent)=>{
        const version=this.propertyOps.version,panel=await this.transport.confirmWasherRuntime(context,expected,intent);
        washerReadVersions.set(panel,version);return panel;
      },
    },()=>{if(this.context)this.render(true);},(context,panel)=>{
      if(sameContext(context,this.context)){this.acceptPanel(panel,washerReadVersions.get(panel)??this.propertyOps.version,false,Date.now());this.panelIsCached=false;}
    },error=>this.handleSessionError(error));
    this.washerCommands = new WasherCommands({
      preview:this.transport.washerProgramPreview,start:this.transport.startWasherProgram,confirm:this.transport.confirmWasherProgram,
    },()=>{
      const program=this.washerView==='program';
      if(this.washerCommands.result?.status==='confirmed'){
        this.washerReservationOpen=false;
        const runtime=this.washerDrum===undefined?this.panel?.washerRuntime:this.panel?.washerDrums?.find(drum=>drum.serviceId===this.washerDrum);
        if(program&&runtime?.active){this.washerView='home';this.washerDraft=undefined;this.washerSelectedProgram=undefined;}
      }
      if(this.context&&(program||this.washerView==='runtime'))this.render(true);
    },panel=>{
      if(this.context?.did===panel.did){this.acceptPanel(panel,this.propertyOps.version,false,Date.now());this.panelIsCached=false;}
    },error=>this.handleSessionError(error));
    this.scenes = new HomeScenesState({list:this.transport.homeScenes,run:this.transport.runHomeScene,panel:this.transport.devicePanel,history:this.transport.sensorHistory,write:(device,intent)=>this.writeSceneDevice(device,intent),refresh:()=>this.refreshVisibleState()},()=>this.updateHomeScenes(),error=>this.handleSessionError(error));
    this.router = new RouterState(this.transport.routerOverview,()=>{if(this.context)this.render(true);else this.patchRouterRates();},error=>this.handleSessionError(error));
    this.speaker = new SpeakerState({read:this.transport.speakerPlayer,change:(context,change)=>
      submitPanelControl(context,()=>this.transport.changeSpeaker(context,change)),action:(context,action)=>
      submitPanelControl(context,()=>this.transport.runAction(context,action.siid,action.aiid,[]))},
      ()=>{if(speakerMetadataSupported(this.currentDevice()?.model??''))this.render(true);},e=>this.handleSessionError(e));
    this.scaleHistory = new ScaleHistoryState(this.transport.scaleHistory,
      ()=>{if(this.currentDevice()?.model&&this.context)this.render(true);},e=>this.handleSessionError(e),this.transport.changeScalePending);
    this.healthData = new HealthDataState(this.transport,
      ()=>{if(this.currentDevice()?.model&&this.context)this.render(true);});
    this.bathHeater = new BathHeaterState({read:this.transport.bathHeater,change:this.transport.changeBathHeater},()=>{if(this.currentDevice()?.model===bathHeaterModel)this.render(true)},e=>this.handleSessionError(e));
    this.fryer = new FryerState({read:this.transport.fryer,change:this.transport.changeFryer},()=>{if(this.currentDevice()?.model===fryerModel&&!this.fryerView.picker&&!this.fryerView.confirmation)this.render(true);},e=>this.handleSessionError(e));
    this.ceilingFan = new CeilingFanState({read:this.transport.ceilingFan,change:this.transport.changeCeilingFan},()=>{if(this.currentDevice()?.model===ceilingFanModel)this.render(true)},e=>this.handleSessionError(e));
    this.vacuum = new VacuumState({read:this.transport.vacuum,readMap:this.transport.vacuumMap,change:this.transport.changeVacuum},()=>{if(!this.vacuum.loading)this.deviceOpening.ready();if(this.currentDevice()?.model===vacuumModel)this.render(true);},e=>this.handleSessionError(e));
    this.specVacuum = new SpecVacuumState({read:this.transport.readProperties,readMap:this.transport.vacuumMap,
      send:(context,change)=>submitPanelControl(context,()=>'setting' in change
        ? this.transport.setProperty(context,change.siid,change.piid,change.value)
        : this.transport.runAction(context,change.action.siid,change.action.aiid,[])),
    },()=>{if(vacuumPageEligible(this.currentDevice(),this.panel))this.render(true);},e=>this.handleSessionError(e));
    this.doorbell = new DoorbellState(this.transport.doorbellCloud,()=>{if(isCloudDoorbell(this.currentDevice()?.model??''))this.render(true)},e=>this.handleSessionError(e),this.transport.cameraCareThumbnail);
    this.purifierOptions = new PurifierOptions({read:this.transport.purifierOptions,save:this.transport.changePurifierPush},()=>this.render(true),error=>{this.handleSessionError(error);});
    this.dispenserReminders = new DispenserReminders({read:this.transport.dispenserReminders,save:this.transport.changeDispenserReminder},()=>{if(this.currentDevice()?.model===dispenserModel)this.render(true);},error=>this.handleSessionError(error));
    this.dispenserSelfCheck = new DispenserSelfCheck({run:this.transport.dispenserSelfCheck,confirm:this.transport.confirmDispenserSelfCheck,history:this.transport.dispenserSelfCheckRecords},()=>{if(this.dispenserView.page==='selfcheck'&&this.dispenserSelfCheck.selected?.time===0)this.dispenserView={page:'selfcheck-report'};this.render(true);},(context,panel)=>{if(sameContext(context,this.context)){this.acceptPanel(panel,this.propertyOps.version);this.panelIsCached=false;this.panelHasCachedState=false;}},error=>this.handleSessionError(error));
    this.dispenserSterilization = new DispenserSterilization({run:this.transport.dispenserSterilization,read:this.transport.readProperties},()=>this.render(true),(context,panel)=>{if(sameContext(context,this.context)){this.acceptPanel(panel,this.propertyOps.version);this.panelIsCached=false;this.panelHasCachedState=false;}},error=>this.handleSessionError(error));
    this.dispenserCommands = new DispenserCommands({change:this.transport.changeDispenser,read:this.transport.readProperties},()=>this.render(true),(context,panel)=>{if(sameContext(context,this.context)){this.acceptPanel(panel,this.propertyOps.version);this.panelIsCached=false;this.panelHasCachedState=false;}},error=>this.handleSessionError(error));
    this.fridgeCommands = new FridgeCommands({change:this.transport.changeFridge,read:this.transport.readProperties},()=>this.render(true),(context,panel)=>{if(sameContext(context,this.context)){this.acceptPanel(panel,this.propertyOps.version);this.panelIsCached=false;this.panelHasCachedState=false;}},error=>{this.handleSessionError(error);});
    this.airerCommands = new AirerCommands({lift:this.transport.airerLift,night:this.transport.saveAirerNight,read:this.transport.readProperties},()=>this.render(true),(context,panel)=>{if(sameContext(context,this.context)){this.acceptPanel(panel,this.propertyOps.version);this.panelIsCached=false;this.panelHasCachedState=false;}},error=>{this.handleSessionError(error);});
    const airerReadVersions=new WeakMap<DevicePanel,number>();
    this.specAirerCommands=new SpecAirerCommands({read:async context=>{
      const version=this.propertyOps.version,panel=await this.transport.readProperties(context);airerReadVersions.set(panel,version);return panel;
    },write:(context,change)=>submitPanelControl(context,()=>this.transport.setProperty(context,change.siid,change.piid,change.value))},
    ()=>{if(airerPageEligible(this.currentDevice(),this.panel))this.render(true);},(context,panel)=>{
      if(sameContext(context,this.context)){this.acceptPanel(panel,airerReadVersions.get(panel)??this.propertyOps.version,false,Date.now());this.panelIsCached=false;}
    },error=>this.handleSessionError(error));
    this.purifierCommands = new PurifierCommands({save:this.transport.savePurifierCups,read:this.transport.readProperties},()=>this.render(true),(context,panel)=>{if(sameContext(context,this.context)){this.acceptPanel(panel,this.propertyOps.version);this.panelIsCached=false;this.panelHasCachedState=false;}},error=>{this.handleSessionError(error);});
    this.irRemote = new IrRemoteState({read:this.transport.irRemote,send:this.transport.sendIrKey},()=>{if(!this.irRemote.loading)this.deviceOpening.ready();this.render(true);},e=>this.handleSessionError(e));
  }

  private templateCards?:CardPresentationState;
  private cardPresentationState():CardPresentationState|undefined {
    const snapshot=this.snapshot;if(!snapshot)return;
    const scope=JSON.stringify([this.session?.userId,this.homeEpoch,snapshot.homeId,snapshot.generation]);
    if(this.templateCards?.scope!==scope){
      this.disposeCardPresentations();
      const state:CardPresentationState={scope,sessions:new Map(),observed:new Set(),visible:new Set(),requestKey:'',pending:false,again:false};
      if(typeof IntersectionObserver!=='undefined')state.observer=new IntersectionObserver(entries=>{for(const e of entries){const n=e.target as HTMLElement;if(e.isIntersecting)state.visible.add(n);else state.visible.delete(n);}this.scheduleCardPresentations();},{threshold:.01});
      this.templateCards=state;
    }
    return this.templateCards;
  }
  private disposeCardPresentations():void {
    for(const session of this.switchGroups?.values()??[])session.dispose();this.switchGroups?.clear();
    const state=this.templateCards;if(!state)return;clearTimeout(state.timer);state.observer?.disconnect();for(const session of state.sessions.values())session.dispose();this.templateCards=undefined;
  }
  private templateSession(device:Device):CardControlSession|undefined {
    const state=this.cardPresentationState(),snapshot=this.snapshot;if(!state||!snapshot)return;
    let session=state.sessions.get(device.did);
    if(!session){const context={homeId:snapshot.homeId,generation:snapshot.generation,did:device.did};
      session=new CardControlSession(async change=>{try{const result=await this.transport.homeCardControl(context,change);if(this.templateCards!==state)throw {kind:'staleContext',message:'家庭已经切换。'};this.acceptCardPresentationResult(result);return result;}catch(error){if(this.templateCards===state){const failure=normalizeError(error);this.handleSessionError(failure);if(['staleContext','stateSuperseded'].includes(failure.kind))this.scheduleCardPresentations(true);}throw error;}},()=>this.updateCardPresentationViews());
      session.setActive(false);state.sessions.set(device.did,session);
    }
    session.setAccess(device.online&&!device.sharedReadOnly,device.online);
    session.setExternalIntents(this.cardPropertyIntents(device.did));return session;
  }
  private trackCardPresentation(card:HTMLElement):void {
    const state=this.cardPresentationState();if(!state)return;state.observed.add(card);if(state.observer)state.observer.observe(card);else state.visible.add(card);this.scheduleCardPresentations();
  }
  private scheduleCardPresentations(force=false):void {
    const state=this.templateCards;if(!state)return;if(force)state.requestKey='';clearTimeout(state.timer);state.timer=setTimeout(()=>void this.refreshCardPresentations(state),50);
  }
  private async refreshCardPresentations(state:CardPresentationState):Promise<void>{
    if(this.templateCards!==state||this.disposed)return;
    for(const card of state.observed)if(!card.isConnected){state.observer?.unobserve(card);state.observed.delete(card);state.visible.delete(card);}
    // 大卡片模板只对自家设备请求：共享设备的卡片状态属于别人的家庭，后端没有它们的模板。
    const ids=this.context||this.settingsOpen||this.accountOpen||this.workPaused||!this.root.querySelector('.home-screen .device-grid')?[]:[...new Set([...state.visible].filter(c=>c.isConnected&&c.dataset.cardSize==='large'&&!this.sharedEntry(c.dataset.deviceId??'')).map(c=>c.dataset.deviceId!))].sort();
    for(const [did,session]of state.sessions){session.setActive(ids.includes(did)&&!this.arrangement&&!this.drag.active);if(![...state.observed].some(c=>c.dataset.deviceId===did)&&!session.pendingCount){session.dispose();state.sessions.delete(did);}}
    for(const[did,session]of this.switchGroups??[])session.setActive(!this.workPaused&&!this.context&&!this.settingsOpen&&[...state.visible].some(c=>c.isConnected&&c.dataset.deviceId===did));
    this.updateCardPresentationViews();
    const snapshot=this.snapshot,key=JSON.stringify(ids);if(!snapshot||!ids.length){state.requestKey=key;return;}if(state.requestKey===key)return;
    if(state.pending){state.again=true;return;}state.pending=true;state.requestKey=key;
    try{const values=await this.transport.homeCardPresentations(snapshot.homeId,snapshot.generation,ids);if(this.templateCards!==state)return;
      const updates=new Map(values.map(p=>[p.did,p]));
      for(const did of ids){const device=this.deviceIndex.find(this.snapshot?.devices,did);if(!device)continue;
        const session=this.templateSession(device),update=updates.get(did);if(update)session?.acceptUpdate(update);else session?.unavailable();
      }
      this.updateCardPresentationViews();
    }catch(error){if(this.templateCards===state){for(const id of ids)state.sessions.get(id)?.unavailable();this.handleSessionError(normalizeError(error));this.updateCardPresentationViews();}}
    finally{state.pending=false;if(state.again&&this.templateCards===state){state.again=false;this.scheduleCardPresentations();}}
  }
  private updateCardPresentationViews():void{
    const state=this.templateCards;if(!state||this.workPaused)return;
    if(this.drag.active||this.sceneDrag.active){this.deferredRender=true;return;}
    for(const card of this.root.querySelectorAll<HTMLElement>('.device-grid > .device-card')){
      const device=this.deviceIndex.find(this.snapshot?.devices,card.dataset.deviceId);if(!device)continue;const session=state.sessions.get(device.did);
      session?.setAccess(device.online&&!device.sharedReadOnly,device.online);
      session?.setExternalIntents(this.cardPropertyIntents(device.did));
      updateCardControls(card,session?.presentation,(id,value)=>session?.write(id,value),!this.arrangement&&!this.drag.active);
      const caption=card.querySelector('.device-room'),text=this.deviceCardCaption(device);if(caption&&caption.textContent!==text)caption.textContent=text;
    }
  }
  private acceptCardPresentationResult(result:CardControlResult):void {
    if(this.snapshot?.homeId!==result.homeId||!this.snapshot.devices.some(d=>d.did===result.did))return;
    if(result.submitted){this.templateCards?.sessions.get(result.did)?.receive(result);return;}
    if(result.confirmation){this.templateCards?.sessions.get(result.did)?.receive(result);this.updateCardPresentationViews();return;}
    const session=this.templateCards?.sessions.get(result.did);if(session&&!session.accept(result.presentation??undefined))return;
    this.acceptDesktopCard(result.did,result.card,result.status);this.homeCardChanged();this.updateCardPresentationViews();
  }
  private switchGroups=new Map<string,SwitchGroupSession>();
  private switchGroupSession(card:HomeCardEntry):SwitchGroupSession|undefined{
    if(!card.group||!this.snapshot)return;this.switchGroups??=new Map();let session=this.switchGroups.get(card.did);
    if(!session){const context={homeId:this.snapshot.homeId,generation:this.snapshot.generation,did:card.did},epoch=this.homeEpoch;session=new SwitchGroupSession(async(groupId,on,requestId,confirmOnly)=>{if(epoch!==this.homeEpoch)throw{kind:'staleContext'};return this.transport.changeSwitchGroup(context,groupId,on,requestId,confirmOnly);},()=>this.homeCardChanged(),card=>this.applyGroupCaption(card));this.switchGroups.set(card.did,session);}
    session.accept(card);return session;
  }
  private acceptSwitchGroupResult(result:import('./types').SwitchGroupResult):void{
    if(this.snapshot?.homeId!==result.homeId||!this.snapshot.devices.some(d=>d.did===result.card.did))return;
    if(result.readback)this.applyGroupCaption(result.card);
    this.switchGroupSession(result.card)?.receive(result);
  }
  private applyGroupCaption(card:HomeCardEntry):void{
    const previous=this.homeCards?.statuses?.find(status=>status.did===card.did),status=confirmGroupCaption(previous,card);
    if(status===previous||!status||!this.homeCards)return;
    this.homeCards={...this.homeCards,cards:[...this.homeCards.cards.filter(entry=>entry.did!==card.did),card],statuses:[...(this.homeCards.statuses??[]).filter(entry=>entry.did!==card.did),status]};
  }
  private acceptUiSubmission(event:UiSubmission):void{
    if(!this.snapshot||this.snapshot.homeId!==event.homeId||this.session?.userId!==event.userId||this.session.region!==event.region)return;
    for(const did of event.dids){const device=this.snapshot.devices.find(d=>d.did===did);if(!device)continue;this.templateCards?.sessions.get(did)?.reflect(event.controlIds,event.value,event.sequence);
      const raw=this.homeCards?.cards.find(c=>c.did===did);if(raw?.group)this.switchGroupSession(raw)?.reflect(`${event.siid}:${event.piid}`,event.value===true||event.value===1,event.sequence);
      const property=this.confirmedPanels.get(did)?.services.flatMap(s=>s.properties).find(p=>p.siid===event.siid&&p.piid===event.piid);
      if(property||raw&&!raw.group&&raw.binding.siid===event.siid&&raw.binding.piid===event.piid){const key=this.operationKey(did,event.siid,event.piid);this.propertyContexts.set(key,{context:{homeId:event.homeId,generation:this.snapshot.generation,did},homeEpoch:this.homeEpoch});this.propertyOps.reflect(key,property?event.value:event.value===true||event.value===1,property?.value??raw?.selected??null,event.sequence,property?this.propertyDependencies(did,property):[]);}
    }
  }
  private acceptUiReadbackFailure(event:UiReadbackFailure):void{if(this.snapshot?.homeId!==event.homeId||this.session?.userId!==event.userId||this.session.region!==event.region)return;for(const did of event.dids)for(const field of event.fields){const[siid,piid]=field.id.split(':').map(Number);this.propertyOps.rejectNative(this.operationKey(did,siid,piid),field.sequence);this.templateCards?.sessions.get(did)?.rejectNative(field.id,field.sequence);this.switchGroups?.get(did)?.rejectNative(field.id,field.sequence);}}
  private widgetSupport:WidgetSupport={supported:false,reason:null,pins:[]};
  private widgetRevisions=new WidgetRevisions();
  private widgetIntents=new Map<string,HomeCardIntent>();
  private async refreshWidgetSupport():Promise<void>{try{this.widgetSupport=await desktopWidgets.support();}catch{this.widgetSupport={supported:false,reason:null,pins:[]};}if(!this.disposed)this.patchDashboard();}
  /** 桌面小组件面板：把数据看板、监控画面、设备卡片三类可固定组件集中列出来，不用再去右键菜单里找。 */
  private async showWidgetGallery():Promise<void>{
    await this.refreshWidgetSupport();
    openWidgetGallery({
      support:()=>this.widgetSupport,
      homeId:()=>this.snapshot?.homeId,
      cameras:()=>this.widgetGalleryCameras(),
      deviceName:did=>this.snapshot?.devices.find(device=>device.did===did)?.name??did.slice(-6),
      addData:async kind=>{const snapshot=this.snapshot;if(!snapshot)return;await desktopWidgets.pinData(snapshot.homeId,snapshot.generation,kind);await this.refreshWidgetSupport();},
      addMonitor:async did=>{const snapshot=this.snapshot;if(!snapshot)return;await desktopWidgets.pinMonitor(snapshot.homeId,snapshot.generation,did);await this.refreshWidgetSupport();},
      removePin:async id=>{await desktopWidgets.unpin(id);await this.refreshWidgetSupport();},
      close:()=>{if(!this.disposed)this.render();}
    });
  }
  /** 面板里的摄像头下拉：只列能出画面的机型，离线也留着，方便先固定后等它上线。 */
  private widgetGalleryCameras():readonly {did:string;name:string;roomName?:string;online?:boolean}[]{
    const devices=this.snapshot?.devices??[];
    return devices.filter(device=>monitorEligible(device)).map(device=>({did:device.did,name:device.name,roomName:device.roomName,online:device.online}));
  }
  private acceptWidget(view:WidgetView):void{
    // 监控画面卡片只走桌面前的视频会话，不参与首页设备卡片状态。
    if(view.monitor!=null)return;
    if(view.homeId!==this.snapshot?.homeId||!view.device||!this.widgetRevisions.accept(view.homeId,view.device.did,view.revision))return;
    if(view.pending)this.acceptForeignCardIntent(view.device.did,view.pending,view.origin);
    if(view.pending)this.widgetIntents.set(view.device.did,view.pending);else this.widgetIntents.delete(view.device.did);
    this.acceptDesktopCard(view.device.did,view.card,view.status);this.homeCardChanged();
  }
  private acceptForeignCardIntent(did:string,intent:HomeCardIntent,origin?:string|null):void{
    if(externalIntentSupersedes('main',origin,intent,this.homeCardOps.get(did)?.target))this.homeCardOps.cancel(did,false);
    const card=this.homeCards?.cards.find(c=>c.did===did);if(!card)return;
    const key=this.operationKey(did,card.binding.siid,card.binding.piid);
    if(externalIntentSupersedes('main',origin,intent,this.propertyOps.get(key)?.target))this.propertyOps.cancel(key,false);
  }
  private acceptDesktopCard(did:string,card:HomeCardEntry|null|undefined,status:import('./types').HomeCardStatus|null|undefined):void{
    if(!this.homeCards)return;
    const previous=this.homeCards.statuses?.find(s=>s.did===did);
    if(status?.revision!=null&&previous?.revision!=null&&status.revision<previous.revision)return;
    if(card)this.homeCards={...this.homeCards,cards:[...this.homeCards.cards.filter(c=>c.did!==did),card]};
    if(status)this.homeCards={...this.homeCards,statuses:[...(this.homeCards.statuses??[]).filter(s=>s.did!==did),retainConfirmedStatus(previous,status)]};
  }
  private async openDesktopWidget(homeId:string,did:string):Promise<void>{
    this.startupIntent='cancelled';this.closeDeviceMenu();this.clearPanel();this.settingsOpen=false;this.accountOpen=false;
    if(this.selectedHomeId!==homeId||!this.snapshot){if(!this.homes.some(h=>h.id===homeId))await this.loadHomes();if(!this.homes.some(h=>h.id===homeId))return;await this.selectHome(homeId);}
    if(this.snapshot?.homeId!==homeId)return;const device=this.snapshot.devices.find(d=>d.did===did);if(device)await this.openPanel(device);
  }
  private disposed=false;
  private lifetime=new AbortController();
  private deviceOpening=new DeviceOpening(()=>{if(this.context)this.render(true);});
  private devicePreviewCache=new Map<string,{panel:DevicePanel;cachedAt:number;hasCachedState:boolean;washerConfig?:WasherConfigReport;at:number}>();
  private washerConfig:WasherConfigReport|undefined;
  private washerLoading=false;
  private washerReadAt:number|undefined;
  private washerView:WasherView='home';
  private washerProgramBack:'home'|'more'='home';
  private washerDraft:WasherDraft|undefined;
  private washerReservationOpen=false;
  private washerSelectedProgram:WasherProgram|undefined;
  private washerDrum:number|undefined;
  private washerRuntimeConfirmation:WasherRuntimeControl|undefined;
  private washerRuntimeExitTimer:ReturnType<typeof setTimeout>|undefined;
  private washerRuntimeCommands:WasherRuntimeCommands;
  private washerCommands:WasherCommands;

  private session: SessionView | undefined;
  private accountProfile:AccountProfile|undefined;
  private profileError=false;
  private starting = true;
  private region = 'cn';
  private loginState: LoginState = 'idle';
  private loginError: AppError | undefined;
  private qr: QrView | undefined;
  private loginEpoch = 0;
  private loginTimer: ReturnType<typeof setTimeout> | undefined;
  private homes: Home[] = [];
  private homesLoading = false;
  private homeContentLoading = false;
  private homeError: AppError | undefined;
  private selectedHomeId = '';
  private snapshot: HomeSnapshot | undefined;
  private homeEpoch = 0;
  private homeCards:HomeCardReport|undefined;
  private homeStatusFilter:DeviceStatusFilter=readDeviceStatusFilter();
  private scenesView=new HomeScenesView();
  private scenes:HomeScenesState;
  private router:RouterState;
  
  
  
  
  
  
  
  
  
  
  
  
  private homeCardsReadVersion=0;
  private homeCardNoticeRevision=0;
  private homeCardsRequest:{homeId:string;generation:number;promise:Promise<void>}|undefined;
  private homeCardOps=new PropertyOperations((key,value)=>this.homeCardRequest(key,value,false),(key,value)=>this.homeCardRequest(key,value,true),()=>this.homeCardChanged());
  private homeBusy = false;
  private roomId = '*';
  private context: DeviceContext | undefined;
  /** 打开面板的设备副本：共享设备不在当前家庭设备表里，渲染时仍要能找到它。 */
  private panelDevice: Device | undefined;
  private panel: DevicePanel | undefined;
  private speaker:SpeakerState;
  private scaleHistory:ScaleHistoryState;
  private healthData:HealthDataState;
  private bathHeater:BathHeaterState;
  private fryerView:FryerView={};
  private fryer:FryerState;
  private cooking:ReportOperations<DevicePanel,CookingCommand>;
  private cookingView:CookingView;
  private cookingEditor:CookingEditor={};
  private kitchenCycleView:KitchenCycleView;
  private kitchenCycleReadAt?:number;
  private ceilingFan:CeilingFanState;
  private curtainMotion=new CurtainMotion();
  private curtainMotions=new Map<string,CurtainMotion>();
  private vacuum:VacuumState;
  private specVacuum:SpecVacuumState;
  private doorbell:DoorbellState;
  private doorbellPlayer?:DoorbellPlayer;
  private uiResources: DeviceUiResources | undefined;
  private uiResourcesRequest: { epoch: number; promise: Promise<void> } | undefined;
  private uiResourcesRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  private uiResourcesRefreshAttempts = 0;
  private uiResourcesError: string | undefined;
  private panelLoading = false;
  private deviceDataPresented = false;
  private panelError: AppError | undefined;
  private purifierView:PurifierView=newPurifierView();
  private purifierOptions:PurifierOptions;
  private purifierGuide:ReturnType<typeof purifierGuidePage>|undefined;
  private airerView:AirerView={page:'home'};
  private dispenserView:DispenserView={page:'home'};
  private dispenserReminderView:ReminderView={page:'settings'};
  private dispenserReminders:DispenserReminders;
  private dispenserSelfCheck:DispenserSelfCheck;
  private dispenserSterilization:DispenserSterilization;
  private dispenserCommands:DispenserCommands;
  private fridgeCommands:FridgeCommands;
  private airerCommands:AirerCommands;
  private specAirerCommands:SpecAirerCommands;
  private purifierCommands:PurifierCommands;
  private sensorHistory: SensorHistory | undefined;
  private historyLoading = false;
  private historyError: AppError | undefined;
  private historyReadAt = 0;
  private renderedHistoryKey = '';
  private energyData:EnergyReport|undefined;
  private energyLoading=false;
  private energyError:AppError|undefined;
  private energyEpoch=0;
  private energyReadAt=0;
  private renderedContext: DeviceContext | undefined;
  private renderedHomeId='';
  private panelNotice: Notice | undefined;
  private panelEpoch = 0;
  private presentationRoute=new DevicePresentationRoute();
  private cameraPlayer?:CameraPlayer;
  /** 看家助手气泡通知：每台摄像头一个开关，报警时在右下角弹系统气泡。 */
  private cameraAlertSwitches:CameraAlertSwitches={};
  /** 气泡停留时长（7/25 秒）：全局偏好，用户在监控清单里切换。 */
  private cameraAlertDuration:CameraAlertDuration=readCameraAlertDuration();
  private cameraAlertSeen:CameraAlertSeen={};
  private cameraAlertScope='';
  private cameraAlertClicks?:Promise<(()=>void)|undefined>;
  private cameraInboxClickBound=false;
  private pendingCameraAlarm?:{did:string;date:string;eventId:string};
  private cameraAlerts=new CameraAlertCenter({
   targets:()=>this.cameraAlertTargets(),
   read:(context,date)=>this.transport.cameraCare(context,date),
   switches:()=>this.cameraAlertSwitches,
   setSwitch:(did,on)=>this.persistCameraAlertSwitch(did,on),
   seen:()=>this.cameraAlertSeen,
   saveSeen:seen=>{this.cameraAlertSeen=seen;writeCameraAlertSeen(cameraAlertSeenKey(this.session?.userId,this.snapshot?.homeId),seen);},
   notify:alert=>notifyCameraAlert(alert,this.cameraAlertDuration),
   open:(did,date,eventId)=>void this.openCameraAlarm(did,date,eventId),
  });
  /** 洗衣机/电饭锅等工作完成气泡：每台设备一个开关，按 账号 + 家庭 存。 */
  private applianceAlertSwitches:ApplianceAlertSwitches={};
  private applianceAlertScope='';
  private applianceAlertClicks?:Promise<(()=>void)|undefined>;
  private applianceAlerts=new ApplianceAlertCenter({
   targets:()=>this.applianceAlertTargets(),
   read:async ids=>{
    const snapshot=this.snapshot;
    if(!snapshot)return {statuses:[]};
    return this.transport.homeCards(snapshot.homeId,snapshot.generation,ids);
   },
   switches:()=>this.applianceAlertSwitches,
   setSwitch:(did,on)=>this.persistApplianceAlertSwitch(did,on),
   notify:alert=>notifyApplianceAlert(alert,this.cameraAlertDuration),
  });
  private mediaPageLoad?:{kind:'camera'|'doorbell';epoch:number;failed:boolean};
  private loadMediaDrawer(kind:'camera'|'doorbell',device:Device):HTMLElement{
    const epoch=this.panelEpoch;
    let load=this.mediaPageLoad;
    const start=()=>{
      const pending={kind,epoch,failed:false};this.mediaPageLoad=pending;
      const current=()=>!this.disposed&&this.panelEpoch===epoch&&this.mediaPageLoad===pending;
      void (kind==='camera'?import('./camera-page').then(({CameraPlayer})=>{
        if(current())this.cameraPlayer=new CameraPlayer(()=>{if(isCloudDoorbell(this.currentDevice()?.model??'')&&this.doorbell.view==='live'){this.cameraPlayer?.dispose();this.doorbell.view='events';this.render(true);}else this.closePanel();}, this.transport);
      }):import('./doorbell-player').then(({DoorbellPlayer})=>{
        if(current())this.doorbellPlayer=new DoorbellPlayer(()=>{this.doorbell.view='events';this.render(true);}, this.transport);
      })).then(()=>{if(current()){this.mediaPageLoad=undefined;this.render(true);this.applyPendingCameraAlarm();}},()=>{if(current()){pending.failed=true;this.render(true);}});
      return pending;
    };
    if(load?.kind!==kind||load.epoch!==epoch)load=start();
    const stage=element('div','device-stage'),page=element('section','device-page device-page-loading');
    page.append(button('返回','button',()=>this.closePanel()),element('h2','',device.name),
      load.failed?button('重新加载','button',()=>{start();this.render(true);}):loading('正在加载视频…'));
    stage.append(page);return stage;
  }
  private controlBusy = false;
  private panelIsCached=false;
  private panelCachedAt:number|null=null;
  private panelHasCachedState=false;
  private readonly lightTabs = new Map<number,LightColorTab>();
  private operationNoticeRevision=0;
  private propertyOps=new PropertyOperations((key,value)=>this.propertyRequest(key,value,false),(key,value)=>this.propertyRequest(key,value,true),()=>this.propertyOperationChanged());
  private confirmedPanels=new Map<string,DevicePanel>();
  private confirmedPanelVersions=new Map<string,number>();
  private homeCardsPropertyReadVersion=0;
  private propertyContexts=new Map<string,{context:DeviceContext;homeEpoch:number;homePower?:boolean;homeCamera?:boolean;homeCurtain?:boolean;playbackEpoch?:number}>();
  private deviceSends=new Map<string,Promise<void>>();
  
  private sessionNotice: AppError | undefined;
  private logoutBusy = false;
  private homeRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  private panelRefreshTimer: ReturnType<typeof setTimeout> | undefined;
  private panelDrafts = new Map<string, string>();
  private linkedPanels = new Map<string, DevicePanel>();
  private linkedErrors = new Map<string, string>();
  private accountOpen = false;
  private accountMenuOpen = false;
  private application=new ApplicationSettingsController(()=>{this.render();});
  private startupIntent:'pending'|'done'|'cancelled'='pending';private startupRetry?:ReturnType<typeof setTimeout>;private inBackground=false;private startupForced=false;
  private updateCheckBoot?:ReturnType<typeof setTimeout>;private updateCheckTimer?:ReturnType<typeof setInterval>;
  private settingsOpen = false;
  private settingsView=createSettingsViewState();
  private monitorSettingsReturn?:typeof this.settingsView;
  private monitorRunning=false;private monitorStartEpoch=0;
  private monitorCatalog=new MonitorCatalogController(()=>this.render());
  /** 账号级设备目录：别人共享给我的家庭里的设备，并到首页一起显示。 */
  private households=new HouseholdDevicesController(()=>{if(!this.settingsOpen&&!this.accountOpen)this.render();void this.loadSharedSwitches();});
  /** 共享设备开关通道的读取结果；卡片和看板都用它合成电源开关。 */
  private sharedSwitches:Record<string,{on:boolean|null;siid:number;piid:number;pending?:boolean}>={};
  /** 共享设备目录的投影缓存：did → 所属家庭，避免每帧重算。 */
  private sharedCache?:{data:HouseholdDevices[]|undefined;homeId:string|undefined;map:Map<string,SharedDeviceEntry>};
  private sharedSwitchAt=0;
  private sharedSwitchFlight?:Promise<void>;
  /** 共享设备目录上一次拉取的时间；每个家庭一次云端往返，自动刷新别太勤。 */
  private sharedRefreshedAt=0;
  private monitorMinimized=false;
  private monitorOpening=false;
  private monitorCardSignature='';
  // 首页音箱卡片只缓存云端确认过的播放详情，失败即丢弃，不回填旧曲目。
  private speakerCards=new Map<string,{at:number;player:SpeakerPlayer}>();
  // 连续三次取不到详情就停止轮询该设备，避免对不支持 ubus 的音箱反复发请求。
  private speakerFailures=new Map<string,number>();
  private speakerCardTimer?:ReturnType<typeof setInterval>;
  // 标题栏音乐入口：只盯当前选中音箱的播放详情，面板打开/操作后立刻刷新。
  private musicPanel?:ReturnType<typeof mountMusicPanel>;
  private titlebarRefresh?:HTMLButtonElement;
  private musicSpeakerDid?:string;
  private musicTimer?:ReturnType<typeof setInterval>;
  private musicReports=new Map<string,SpeakerPlayer>();
  private musicLyrics=new Map<string,{key:string;loading:boolean;report?:SpeakerLyrics|null;error?:string;at:number}>();
  private musicLoading=false;
  private musicError?:string;
  // 第三方智能（海尔智家）：账号快照、登录/控制忙态与当前打开的设备详情。
  private haier?:HaierSnapshot;
  private haierLoading=false;
  private haierBusy=false;
  private haierError?:string;
  private thirdPartyDeviceId?:string;
  private thirdPartyProvider?:'haier'|'midea'|'ezviz';
  // 第三方智能 · 美的美居：账号快照、登录/控制忙态与局域网轮询。
  private midea?:MideaSnapshot;
  private mideaLoading=false;
  private mideaBusy=false;
  private mideaError?:string;
  private mideaTimer?:ReturnType<typeof setInterval>;
  // 第三方智能 · 萤石 EZVIZ：账号快照、登录/验证码忙态。
  private ezviz?:EzvizSnapshot;
  private ezvizLoading=false;
  private ezvizBusy=false;
  private ezvizError?:string;
  // 第三方智能 · 萤石/海康局域网摄像头。
  private lanCameras?:LanCameraSnapshot;
  private lanCameraLoading=false;
  private lanCameraBusy=false;
  private lanCameraError?:string;
  private lanCameraDiscovered:DiscoveredCamera[]=[];
  // 第三方智能 · 大金空调局域网直连。
  private daikin?:DaikinSnapshot;
  private daikinLoading=false;
  private daikinBusy=false;
  private daikinError?:string;
  private daikinDiscovered:DiscoveredDaikin[]=[];
  // 第三方智能 · 格力空调局域网直连。
  private gree?:GreeSnapshot;
  private greeLoading=false;
  private greeBusy=false;
  private greeError?:string;
  private greeDiscovered:DiscoveredGree[]=[];
  // 第三方智能 · TCL 空调局域网直连。
  private tclAc?:TclAcSnapshot;
  private tclAcLoading=false;
  private tclAcBusy=false;
  private tclAcError?:string;
  private tclAcDiscovered:DiscoveredTclAc[]=[];
  // 第三方智能 · 云鲸扫地机器人局域网接入。
  private narwal?:NarwalSnapshot;
  private narwalLoading=false;
  private narwalBusy=false;
  private narwalError?:string;
  // 第三方智能 · 松下电视（VIERA）局域网接入。
  private panasonicTv?:PanasonicTvSnapshot;
  private panasonicTvLoading=false;
  private panasonicTvBusy=false;
  private panasonicTvError?:string;
  // 路由器网速常显：首页每 6 秒只读 device_list 一个接口，失败保留上次读数。
  private routerCards=new Map<string,{at:number;down:number|null;up:number|null}>();
  private routerFailures=new Map<string,number>();
  private routerRetryAt=new Map<string,number>();
  private routerCardTimer?:ReturnType<typeof setInterval>;
  // 体重秤卡片常显最近一次体重：称重是低频事件，首页加载取一次、之后每 5 分钟刷新。
  private scaleCardWeights=new Map<string,{at:number;kg:number}>();
  private scaleCardFailures=new Map<string,number>();
  private scaleCardTimer?:ReturnType<typeof setInterval>;
  // 数据看板：本地每 2 分钟采样一次，只存当前家庭，保留 7 天。
  private dashboardPoints:DashboardPoint[]=[];
  /** 温度/湿度实际取自哪台设备：手动指定的，或自动接入的温湿度计。 */
  private dashboardClimate?:{device?:string;manual?:boolean};
  /** 云端用电统计：今日/本月合计、逐台分项与近 14 天趋势。 */
  private dashboardEnergy?:DashboardEnergy;
  private dashboardWater?:DashboardWater;
  /** 电网账号与缓存的逐日用电：在卡片里登录后更新，每 30 分钟自动刷新一次。 */
  private gridState?:UtilityState;
  private gridSelectedId?:string;
  private gridLoading=false;
  private gridTimer?:ReturnType<typeof setInterval>;
  private dashboardTimer?:ReturnType<typeof setInterval>;
  private dashboardHistoryTimer?:ReturnType<typeof setInterval>;
  /** 已经补过云端历史的家庭+世代，避免每次渲染都重拉。 */
  private dashboardHistoryFor?:string;
  private dashboardHistoryLoading=false;
  private dashboardHistoryRetry?:ReturnType<typeof setTimeout>;
  private dashboardHistoryRetries=0;
  private dashboardHistoryUnavailable=false;
  private dashboardHistoryReload=false;
  private dashboardHistoryClimateRetry:number|undefined;
  private dashboardSampledAt=0;
  /** 打开过带功率读数的设备页：返回首页时要立刻重算一次功率合计。 */
  private dashboardPowerSeen=false;
  /** 开关动作按下的设备：功率要过几秒才报上来，这里追着读几次。 */
  private powerWatchTimers=new Map<string,ReturnType<typeof setTimeout>[]>();
  private greetingTimer?:ReturnType<typeof setInterval>;
  /** 首页问候条的当前地区天气：取不到就是 null，UI 隐藏这一段。 */
  private localWeather:{city:string;temperature:number;humidity:number;weatherCode:number;description:string}|null|undefined;
  private weatherFetchedAt=0;
  private weatherTimer?:ReturnType<typeof setInterval>;
  private preferencesLoading = false;
  private preferencesError: AppError | undefined;
  private preferences = new PreferenceOperations(change => {
    const snapshot = this.snapshot;
    if (!snapshot) return Promise.reject({kind:'staleContext',message:'家庭已切换。'});
    return this.transport.changeHomePreferences(snapshot.homeId, snapshot.generation, change);
  }, change => this.preferenceChanged(change));
  private homeScrollTop = 0;
  private navigationKey='';
  private popupKey='';
  private motionFromInteraction=false;
  private homeCardBindings=new WeakMap<HTMLElement,string>();
  private roomsScrollLeft = 0;
  private deviceMenu: { did: string; x: number; y: number;kind?:'scene'; large?:boolean } | undefined;
  private scenePicker:HTMLDialogElement|undefined;
  private deferredRender = false;
  private arrangement: CardArrangement | undefined;
  private cardPress = new CardPress();
  private drag = new DeviceDrag({begin:(id,pointerDrag)=>this.beginArrangement(id,undefined,pointerDrag),preview:ids=>{if(this.arrangement)this.arrangement.order=ids;},ended:()=>this.finishCardDrag(),arranging:()=>!!this.arrangement,order:()=>this.arrangement?.order??this.filteredDevices().map(d=>d.did)});
  private sceneDrag=new DeviceDrag({begin:id=>this.beginSceneArrangement(id),preview:ids=>{if(this.arrangement)this.arrangement.sceneOrder=ids;},ended:()=>this.finishCardDrag(),arranging:()=>!!this.arrangement},{grid:'.scene-shortcuts',card:'.scene-task',id:'sceneId'});
  private finishCardDrag():void{
    if(this.drag.active||this.sceneDrag.active)return;
    if(this.arrangement&&this.deferArrangeShortcuts)this.updateArrangementChrome();
    if(!this.deferredRender)return;
    if(this.arrangement)this.homeCardChanged();else this.render();
  }
  private homeMenuOpen = false;
  private uiNotice: Notice | undefined;
  // Model/category routing and visual implementation are separate. These local
  // adapters preserve previously compared device layouts; the schema compiler
  // supplies the generic page and verified standard custom-property additions.
  private readonly deviceVisualAdapters: Partial<Record<PanelLayout, (device: Device) => HTMLElement>> = {
    switch: device => this.renderSwitchPage(device),
    light: device => this.renderLightPage(device, false),
    'light-group': device => this.renderLightPage(device, true),
    fan: device => this.renderFanPage(device),
    'fan-p69': device => this.renderP69FanPage(device),
    'fan-standard': device => this.renderFanPage(device),
    'air-conditioner': device => this.renderAirConditionerPage(device),
    'air-purifier': device => sharedDeviceViews.renderAirPurifierPage.call(this.presenterHost(),device),
    outlet: device => this.renderOutletPage(device),
  };

  /** 进入软件立即检查一次，之后每 6 小时复查；失败保持静默，不打断使用。 */
  private scheduleUpdateCheck():void{
    if(this.updateCheckBoot)clearTimeout(this.updateCheckBoot);
    if(this.updateCheckTimer)clearInterval(this.updateCheckTimer);
    // 0 延迟：窗口首帧已经渲染完，检查与界面刷新并行，不占用启动等待。
    this.updateCheckBoot=setTimeout(()=>{void this.runUpdateCheck();},0);
    this.updateCheckTimer=setInterval(()=>{void this.runUpdateCheck();},6*60*60*1000);
  }

  private async runUpdateCheck(manual=false):Promise<void>{
    if(this.disposed)return;
    try{
      const status=await api.checkAppUpdate();
      this.application.acceptUpdate(status,this.settingsOpen);
      if(status.state==='available'||status.state==='ready')await showUpdateAvailable(status);
      else if(manual)showToast(document.body,status.state==='current'?`已是最新版本 v${status.currentVersion}`:(status.message||'暂时无法检查更新，请稍后重试。'),status.state==='current');
    }catch{/* 网络或服务异常时静默返回，设置页仍可手动检查 */}
  }

  async start(): Promise<void> {
    this.render();
    // Start the two independent local reads while native event listeners bind.
    const sessionRead=this.transport.session().then(session=>({session}),error=>({error}));
    const applicationRead=isTauri()?this.application.load():undefined;
    window.addEventListener('pagehide',()=>{
      this.disposed=true;this.disposeCardPresentations();this.lifetime.abort();++this.loginEpoch;++this.homeEpoch;
      for(const timer of [this.loginTimer,this.homeRefreshTimer,this.panelRefreshTimer,this.stateTimer,this.idleHeartbeat,this.startupRetry,this.uiResourcesRefreshTimer,this.updateCheckBoot,this.updateCheckTimer,this.speakerCardTimer,this.musicTimer,this.mideaTimer,this.routerCardTimer,this.scaleCardTimer,this.dashboardTimer,this.dashboardHistoryTimer,this.gridTimer,this.dashboardHistoryRetry,this.greetingTimer,this.weatherTimer])clearTimeout(timer);
      this.clearPanel();this.resetLocalView();this.devicePreviewCache.clear();disposeHistoryCharts();
    },{once:true});
    if(isTauri()){
      const registered=await Promise.allSettled([
        listen<{fullscreen:boolean;visible:boolean;minimized:boolean}>('desktop-native-state',event=>{adoptFullscreen(event.payload.fullscreen);window.dispatchEvent(new CustomEvent('desktop-window-state',{detail:{minimized:event.payload.minimized||!event.payload.visible}}));}),
        listen<string>('desktop-action',event=>{void this.desktopAction(event.payload);}),
        listen<boolean>('monitor-window-state',event=>{if(!event.payload&&this.monitorRunning){this.monitorRunning=false;this.render();}}),
        listen<DeviceStatusFilter>('device-status-filter-changed',event=>{
         // 九宫格窗口改了筛选，同步到首页图标卡片。
         const show=event.payload;
         if(!show||typeof show.online!=='boolean'||typeof show.offline!=='boolean')return;
         if(show.online===this.homeStatusFilter.online&&show.offline===this.homeStatusFilter.offline)return;
         this.homeStatusFilter={online:show.online,offline:show.offline};
         writeDeviceStatusFilter(this.homeStatusFilter);
         this.render();
        }),
        listen('desktop-widgets-changed',()=>{void this.refreshWidgetSupport();}),
        listen<WidgetView>('desktop-widget-state',event=>this.acceptWidget(event.payload)),
        listen<{homeId:string;did:string}>('desktop-widget-open',event=>{void this.openDesktopWidget(event.payload.homeId,event.payload.did);}),
        listen<CardControlResult>('home-card-presentation',event=>this.acceptCardPresentationResult(event.payload)),
        listen<import('./types').SwitchGroupResult>('switch-group-result',event=>this.acceptSwitchGroupResult(event.payload)),
        listen<UiSubmission>('ui-control-submitted',event=>this.acceptUiSubmission(event.payload)),
        listen<UiReadbackFailure>('ui-control-readback-failed',event=>this.acceptUiReadbackFailure(event.payload)),
        listen<{homeId:string;did:string;intent:HomeCardIntent;revision:number;origin?:string}>('desktop-card-intent',event=>{const v=event.payload;if(v.homeId===this.snapshot?.homeId&&this.widgetRevisions.accept(v.homeId,v.did,v.revision)){this.acceptForeignCardIntent(v.did,v.intent,v.origin);this.widgetIntents.set(v.did,v.intent);this.homeCardChanged();}}),
        listen<{homeId:string;did:string;revision:number;result:import('./types').HomeCardResult|null}>('desktop-card-result',event=>{const v=event.payload;if(v.homeId===this.snapshot?.homeId&&this.widgetRevisions.accept(v.homeId,v.did,v.revision)){this.widgetIntents.delete(v.did);this.acceptDesktopCard(v.did,v.result?.card,v.result?.status);this.homeCardChanged();}}),
        listen('application-settings-changed',()=>{void this.application.load();}),
        listen('app-update-check',()=>{void this.runUpdateCheck(true);}),
        listenResourceState('main',state=>this.acceptResourceState(state)),
        listen<import('./application-settings').AppUpdateStatus>('desktop-update-state',event=>{this.application.acceptUpdate(event.payload,this.settingsOpen);}),
        listenHaierChanged(()=>{void this.loadHaier(false);}),
        listenMideaChanged(()=>{void this.loadMidea(false);}),
        listenEzvizChanged(()=>{void this.loadEzviz(false);}),
        listenLanCameraChanged(()=>{void this.loadLanCameras(false);}),
        listenDaikinChanged(()=>{void this.loadDaikin(false);}),
        listenGreeChanged(()=>{void this.loadGree(false);}),
        listenTclAcChanged(()=>{void this.loadTclAc(false);}),
        listenNarwalChanged(()=>{void this.loadNarwal(false);}),
        listenPanasonicTvChanged(()=>{void this.loadPanasonicTv(false);}),
      ]);
      const cleanup=()=>{for(const result of registered)if(result.status==='fulfilled')result.value();};
      if(this.disposed){cleanup();return;}
      this.lifetime.signal.addEventListener('abort',cleanup,{once:true});
      void this.refreshWidgetSupport();
      void invoke<ResourceState>('desktop_resource_snapshot').then(state=>this.acceptResourceState(state)).catch(()=>{});
      void showAppUpdateResult();
      this.scheduleUpdateCheck();
      this.startSpeakerCardPolling();
      void this.loadHaier(true);
      void this.loadMidea(true);
      void this.loadEzviz(true);
      void this.loadLanCameras(true);
      void this.loadDaikin(true);
      void this.loadGree(true);
      void this.loadTclAc(true);
      void this.loadNarwal(true);
      void this.loadPanasonicTv(true);
      this.mideaTimer=setInterval(()=>{if(this.roomId==='@third-party'&&this.midea?.loggedIn&&!this.mideaBusy&&!this.disposed)void this.refreshMideaQuiet();},20000);
      this.mountMusicPanel();
      this.mountTitlebarRefresh();
      this.musicTimer=setInterval(()=>{void this.pollMusic();},10000);
      void this.pollMusic();
      this.startRouterCardPolling();
      this.startScaleCardPolling();
      this.startGreetingClock();
      this.startDashboardSampling();
      void this.pollSpeakerCards();
      void this.pollRouterCards();
      void this.pollScaleCards();
    }
    document.addEventListener('click',event=>{if(this.startupIntent==='pending'&&this.session?.loggedIn&&(event.target as Element)?.closest('.home-topbar,.room-tabs,.settings-page,.device-card'))this.startupIntent='cancelled';},{capture:true,signal:this.lifetime.signal});
    document.addEventListener('click',()=>{this.motionFromInteraction=true;queueMicrotask(()=>{this.motionFromInteraction=false;});},{capture:true,signal:this.lifetime.signal});
    window.addEventListener('monitor-exit',()=>this.exitMonitor(),{signal:this.lifetime.signal});
    window.addEventListener('desktop-open-settings',()=>{void this.desktopAction('settings');},{signal:this.lifetime.signal});
    window.addEventListener('desktop-open-widgets',()=>{void this.desktopAction('widgets');},{signal:this.lifetime.signal});
    window.addEventListener('desktop-window-state',event=>{this.monitorMinimized=!!(event as CustomEvent<{minimized:boolean}>).detail?.minimized;this.syncWindowPolling();},{signal:this.lifetime.signal});
    document.addEventListener('visibilitychange',()=>this.syncWindowPolling(),{signal:this.lifetime.signal});
    document.addEventListener('keydown',event=>{if(event.key!=='Escape')return;if(this.cameraPlayer?.stage.isConnected&&this.cameraPlayer.dismissPopup()){event.preventDefault();event.stopImmediatePropagation();}},{capture:true,signal:this.lifetime.signal});
    window.addEventListener('resize',()=>{this.closeDeviceMenu();this.cardPress.clear();this.drag.cancel();this.sceneDrag.cancel();for(const grid of this.root.querySelectorAll<HTMLElement>('.device-grid'))sizeDeviceGrid(grid);for(const host of this.root.querySelectorAll<HTMLElement>('.home-screen .scene-shortcuts'))sizeSceneShortcuts(host);},{signal:this.lifetime.signal});
    document.addEventListener('click',event=>{
      const target=event.target;if(!(target instanceof Element))return;
      if(this.deviceMenu&&!target.closest('.device-context-menu')){this.closeDeviceMenu();return;}
      if(this.accountMenuOpen&&!target.closest('.account-menu,.home-account')){this.accountMenuOpen=false;this.render();return;}
      if(this.homeMenuOpen&&!target.closest('.home-menu,.home-title,.home-account')){this.homeMenuOpen=false;this.render();return;}
      if(this.context&&target.classList.contains('device-stage')&&!this.controlBusy)this.closePanel();
    },{signal:this.lifetime.signal});
    document.addEventListener('keydown', event => {
      if(this.scenePicker?.open)return;
      if(event.key==='Tab'&&(this.fryerView.picker||this.fryerView.confirmation))return;
      if(event.key==='Tab'&&(this.dispenserView.picker||this.dispenserView.discard||this.dispenserSterilization.confirming||this.dispenserSelfCheck.confirming||this.dispenserReminderView.picker||this.dispenserReminderView.confirmation))return;
      if(event.key==='Tab'&&(this.washerReservationOpen||this.washerRuntimeConfirmation||this.purifierView.picker||this.purifierView.confirm||this.purifierView.settingDialog||this.airerView.picker))return;
      if(event.key==='Tab'&&this.context&&!this.accountOpen){
        const page=this.root.querySelector('.device-page'),scope=page?.classList.contains('page-washer')?(page.querySelector('.history-date-picker,.washer-choice-dialog,.washer-order-dialog')??page):page,items=scope?[...scope.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]')].filter(node=>node.getClientRects().length):[];
        if(items.length&&(!items.includes(document.activeElement as HTMLElement)||(event.shiftKey?document.activeElement===items[0]:document.activeElement===items.at(-1)))){event.preventDefault();(event.shiftKey?items.at(-1)!:items[0]).focus();}
      }
      if (event.key === 'Escape') {
        if(this.currentDevice()?.model===dispenserModel){
          if(this.dispenserReminderView.picker||this.dispenserReminderView.confirmation){this.dispenserReminderView.picker=undefined;this.dispenserReminderView.confirmation=undefined;this.render(true);return;}if(this.dispenserSelfCheck.confirming){this.dispenserSelfCheck.confirming=false;this.render(true);return;}if(this.dispenserSterilization.confirming){this.dispenserSterilization.confirming=false;this.render(true);return;}
          if(this.dispenserView.picker||this.dispenserView.discard){this.dispenserView.picker=undefined;this.dispenserView.discard=false;this.render(true);return;}
          if(this.dispenserView.page!=='home'){this.root.querySelector<HTMLButtonElement>('.device-page .device-page-header button')?.click();return;}
        }
        if(this.arrangement){this.finishArrangement(false);}
        else if(this.drag.active||this.sceneDrag.active){this.drag.cancel();this.sceneDrag.cancel();this.render();}
        else if(this.deviceMenu){this.closeDeviceMenu();}
        else if(this.accountMenuOpen){this.accountMenuOpen=false;this.render();this.root.querySelector<HTMLButtonElement>('.home-account')?.focus();}
        else if(this.homeMenuOpen){this.homeMenuOpen=false;this.render();(document.querySelector<HTMLButtonElement>('.desktop-title-home .home-account')??this.root.querySelector<HTMLButtonElement>('.home-title'))?.focus({preventScroll:true});}
        else if(this.accountOpen&&!this.logoutBusy){this.accountOpen=false;this.render();}
        else if(this.settingsOpen){this.settingsOpen=false;this.render();}
        else if(this.fryerView.picker){this.fryerView.picker=undefined;this.render(true);}
        else if(this.fryerView.confirmation){this.fryerView.confirmation=undefined;this.render(true);}
        else if(this.fryerView.draft){this.fryerView.draft=undefined;this.render(true);}
        else if(this.cookingEditor.picker||this.cookingEditor.confirmStop||this.cookingEditor.reservation){this.cookingEditor={};this.render(true);}
        else if(this.cookingView){this.cookingView=undefined;this.render();}
        else if(this.kitchenCycleView)this.root.querySelector<HTMLButtonElement>('.device-page-header .page-icon-button')?.click();
        else if(this.airerView.picker){this.airerView.picker=undefined;this.render(true);}
        else if(this.airerView.page!=='home'){this.airerView={page:'home'};this.render(true);}
        else if(this.purifierView.settingDialog){this.purifierView.settingDialog=undefined;this.render(true);}
        else if(this.purifierView.picker){this.purifierView.picker=undefined;this.render(true);}
        else if(this.purifierView.confirm){this.purifierView.confirm=undefined;this.render(true);}
        else if(this.purifierView.page!=='home'){if(this.purifierView.draft){this.purifierView.confirm='leave';this.render(true);}else{this.purifierView={page:['pipeline','water-mode','compatibility','guide'].includes(this.purifierView.page)?'functions':'home',filter:0};this.render(true);}}
        else if(this.washerRuntimeConfirmation){this.washerRuntimeConfirmation=undefined;this.render(true);}
        else if(this.washerReservationOpen)this.closeWasherOrder();
        else if(this.washerDraft?.selector){this.washerDraft={...this.washerDraft,selector:undefined};this.render(true);}
        else if(this.washerView==='runtime')this.backFromWasherRuntime();
        else if(this.washerView!=='home')this.backFromWasherFunctions();
        else if (this.context) this.closePanel();
      }
    },{signal:this.lifetime.signal});
    document.addEventListener('scroll',()=>this.closeDeviceMenu(),{capture:true,signal:this.lifetime.signal});
    const sessionResult=await sessionRead;
    if(this.disposed)return;
    try {
      if('error' in sessionResult)throw sessionResult.error;
      this.session = sessionResult.session;
      this.region = this.session.region;
    } catch (error) { this.loginError = normalizeError(error); }
    this.starting = false;
    this.render();
    if (this.session?.loggedIn) {void this.loadAccountProfile();await applicationRead;if(!this.disposed&&this.session?.loggedIn)await this.loadHomes();}
  }

  private async loadAccountProfile():Promise<void>{
    const session=this.session;if(!session?.loggedIn)return;
    try{const profile=await this.transport.accountProfile();if(this.session!==session)return;this.accountProfile=profile;this.profileError=false;this.render();}
    catch{if(this.session!==session)return;this.profileError=true;this.render();}
  }

  private accountAvatar(className:string):HTMLElement{
    // 标题栏头像只显示账号头像图片，拿不到资料/图片时用默认人像图标兜底，不显示昵称首字。
    const fallback=():Node=>{
      const initial=this.accountProfile?.displayName?.slice(0,1)||'Mi';
      if(className!=='home-account-avatar'||!document.body.classList.contains('desktop-framed'))return document.createTextNode(initial);
      const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
      svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('class','account-avatar-fallback');svg.setAttribute('aria-hidden','true');svg.setAttribute('fill','currentColor');
      svg.innerHTML='<circle cx="12" cy="8.2" r="4.2"/><path d="M3.6 21a8.4 8.4 0 0 1 16.8 0Z"/>';
      return svg;
    };
    const avatar=element('span',className);
    avatar.append(fallback());
    const applyFallback=()=>{avatar.replaceChildren(fallback());avatar.dataset.avatarLoaded='false';};
    if(this.accountProfile?.avatarUrl){
      const image=element('img');image.src=this.accountProfile.avatarUrl;image.alt='';image.referrerPolicy='no-referrer';
      image.addEventListener('load',()=>{avatar.dataset.avatarLoaded='true';});
      image.addEventListener('error',()=>{image.remove();applyFallback();});
      avatar.replaceChildren(image);
    }
    return avatar;
  }

  private currentHome(): Home | undefined { return this.homes.find(home => home.id === this.selectedHomeId); }
  private readonly deviceIndex=new IdentityIndex<Device>();
  private readonly cardIndex=new IdentityIndex<HomeCardEntry>();
  private currentDevice(): Device | undefined {
    const found=this.deviceIndex.find(this.snapshot?.devices,this.context?.did);
    // 共享设备不在当前家庭的设备表里，用打开面板时记住的那份兜底。
    if(found)return found;
    return this.panelDevice&&this.panelDevice.did===this.context?.did?this.panelDevice:undefined;
  }

  private handleSessionError(error: AppError): void {
    if (!isSessionError(error)) return;
    this.region = this.session?.region ?? this.region;
    ++this.loginEpoch; ++this.homeEpoch;
    if (this.loginTimer) clearTimeout(this.loginTimer);
    if (this.homeRefreshTimer) clearTimeout(this.homeRefreshTimer);
    this.loginTimer = undefined; this.homeRefreshTimer = undefined;
    this.clearPanel(); this.panelRefreshTimer = undefined;
    this.stopCameraAlerts();this.stopApplianceAlerts();
    void this.application.load();this.session = undefined; this.accountProfile=undefined;this.profileError=false;this.homes = []; this.snapshot = undefined; this.selectedHomeId = '';
    this.homesLoading = false; this.homeBusy = false; this.homeError = undefined;
    this.roomId = '*'; this.homeMenuOpen = false; this.resetLocalView();
    this.accountOpen = false; this.logoutBusy = false; this.uiNotice = undefined; this.sessionNotice = undefined;
    this.qr = undefined; this.loginError = error; this.loginState = 'error'; this.starting = false;
    // The backend has already invalidated this session. Rendering immediately
    // is necessary because old async operations must now fail their epoch
    // guards and therefore cannot be relied on to render from their finally.
    // Do not call logout here: an obsolete failure must not delete a new login.
    this.render();
  }

  private render(deviceOnly=false): void {
    if(this.disposed)return;
    this.scheduleCardPresentations();
    if(this.disposed)return;
    if(this.workPaused){this.resourceRenderPending=true;return;}
    captureSettingsView(this.root,this.settingsView);
    this.monitorCatalog.setAccount(this.session?.loggedIn?this.application.data?.scope??null:null);
    if(this.settingsOpen&&this.settingsView.category==='monitor'&&this.preferences.view?.monitorAllHomes&&!this.monitorCatalog.data&&!this.monitorCatalog.loading&&!this.monitorCatalog.error)void this.monitorCatalog.load();
    // The wall lives in its own window, so the household page always renders.
    // Keep the native pointer owner mounted while reads or metadata resolve.
    // A close, account/home change or action dialog must still replace it.
    if(this.context&&sameContext(this.renderedContext,this.context)&&!this.settingsOpen&&!this.accountOpen&&this.root.querySelector('.device-page [data-interacting="true"]'))return;
    if(this.scenePicker?.open){this.deferredRender=true;return;}
    if(this.arrangement&&this.snapshot?.homeId===this.arrangement.homeId&&this.snapshot.generation===this.arrangement.generation&&!this.context&&!this.settingsOpen&&!this.accountOpen){this.deferredRender=true;this.updateArrangementChrome();return;}
    if((this.drag.active||this.sceneDrag.active)&&this.renderedHomeId===this.selectedHomeId&&!this.settingsOpen&&!this.accountOpen){this.deferredRender=true;return;}
    this.drag.cancel(); this.deferredRender=false;
    const active=(document.activeElement instanceof HTMLElement||document.activeElement instanceof SVGElement)&&this.root.contains(document.activeElement)?document.activeElement:undefined;
    const localFocusKey = active?.dataset.focusKey;
    const focusedControl=active?.closest<HTMLElement>('[data-control]');
    const focusKey=focusedControl?{kind:focusedControl.dataset.control,siid:focusedControl.dataset.siid,piid:focusedControl.dataset.piid,index:[...this.root.querySelectorAll<HTMLElement>('[data-control]')].filter(node=>node.dataset.control===focusedControl.dataset.control&&node.dataset.siid===focusedControl.dataset.siid&&node.dataset.piid===focusedControl.dataset.piid).indexOf(focusedControl),child:active===focusedControl?-1:[...focusedControl.querySelectorAll('button,input,select,[tabindex]')].indexOf(active!)}:undefined;
    const keepFocus=sameContext(this.renderedContext,this.context);
    const historyKey = this.currentDevice()?.model===dispenserModel?`dispenser/${this.dispenserView.page}/${this.dispenserView.modeId??""}/${this.dispenserView.page==='reminders'?this.dispenserReminderView.page:""}`:this.currentDevice()?.model===airerModel?`airer/${this.airerView.page}`:this.currentDevice()?.model==='xiaomi.waterpuri.lx32'?`purifier/${this.purifierView.page}/${this.purifierView.filter}/${this.purifierView.draft?.index??''}`:washerPageEligible(this.currentDevice(),this.panel)?`washer/${this.washerView}/${this.washerDraft?.program??''}`:'';
    const scrollTop = sameContext(this.renderedContext, this.context) && this.renderedHistoryKey === historyKey ? this.root.querySelector('.device-page-scroll')?.scrollTop ?? 0 : 0;
    const homeScroll=this.renderedHomeId===this.selectedHomeId?this.root.querySelector('.home-screen')?.scrollTop??this.homeScrollTop:0;
    const roomsScroll=this.renderedHomeId===this.selectedHomeId?this.root.querySelector('.room-tabs')?.scrollLeft??this.roomsScrollLeft:0;
    this.homeScrollTop=homeScroll;
    this.roomsScrollLeft=roomsScroll;
    if(this.renderedHomeId!==this.selectedHomeId)this.cardPress.clear();
    this.renderedHomeId=this.selectedHomeId;
    this.renderedHistoryKey = historyKey;
    setCurveMotionScope(`${this.context?.homeId??''}/${this.context?.did??''}/${historyKey}`);
    this.renderedContext = this.context ? { ...this.context } : undefined;
    disposeHistoryCharts();
    const previousStage=this.root.querySelector('.app-shell > .device-stage');
    // A page that throws must never leave the shell half rebuilt: that looks
    // like a frozen window with no reaction to clicks.
    const createDeviceStage=()=>{
      try{
        const next=this.renderDrawer(keepFocus&&deviceOnly?previousStage as HTMLElement|null:undefined);
        if(keepFocus&&previousStage&&next!==previousStage)preserveDeviceArtwork(previousStage,next);
        return next;
      }catch(error){
        console.error('Device page render failed',error);
        return this.deviceFailureStage(error);
      }
    };
    if((deviceOnly||!!this.currentDevice()&&cameraPageEligible(this.currentDevice()!))&&previousStage&&this.context&&this.session?.loggedIn&&!this.accountOpen){
      const nextStage=createDeviceStage();if(nextStage!==previousStage)previousStage.replaceWith(nextStage);
    }else{
    this.root.replaceChildren();
    // 标题栏左上角的家庭 pill 由首页渲染重新填充：先清空，避免在设置页/设备页里留下旧按钮。
    const titleHome=document.querySelector<HTMLElement>('.desktop-title-home');
    if(titleHome){titleHome.replaceChildren();titleHome.hidden=true;}
    if (this.starting) { this.root.append(deviceLoading(undefined,'米家',true)); return; }
    if (!this.session?.loggedIn) {this.root.append(this.settingsOpen?this.renderWorkspace():this.renderLogin());if(this.settingsOpen)restoreSettingsView(this.root,this.settingsView); return; }
    const showDevice=!!this.context&&!this.deviceOpening.hidden;
    const shell = element('div', `app-shell${showDevice ? ' has-device-page' : ''}`, this.renderWorkspace());
    if (showDevice) shell.append(createDeviceStage());
    this.root.append(shell);
    // Resolve connected grid tracks before restoring scroll. A later change
    // from the initial single column makes browser scroll anchoring move home.
    for(const grid of shell.querySelectorAll<HTMLElement>('.home-screen .device-grid'))sizeDeviceGrid(grid);
    for(const host of shell.querySelectorAll<HTMLElement>('.home-screen .scene-shortcuts'))sizeSceneShortcuts(host);
    }
    const scroll = this.root.querySelector('.device-page-scroll'); if (scroll) scroll.scrollTop = scrollTop;
    const homeScrollView=this.root.querySelector('.home-screen');if(homeScrollView)homeScrollView.scrollTop=homeScroll;
    const roomStrip=this.root.querySelector('.room-tabs');if(roomStrip)roomStrip.scrollLeft=roomsScroll;
    const devicePage=this.root.querySelector<HTMLElement>('.device-page');
    if(devicePage){devicePage.setAttribute('role','dialog');devicePage.setAttribute('aria-modal','true');devicePage.tabIndex=-1;}
    if (this.accountOpen) this.root.append(this.renderAccount());
    if (this.deviceMenu&&!this.context&&!this.settingsOpen) this.root.append(this.renderDeviceMenu());
    if(localFocusKey&&!this.context&&!this.settingsOpen){const target=[...this.root.querySelectorAll<HTMLElement>('[data-focus-key]')].find(node=>node.dataset.focusKey===localFocusKey)??this.root.querySelector<HTMLElement>('.hidden-devices button,.settings-header button');target?.focus({preventScroll:true});}
    if(keepFocus&&localFocusKey&&this.context)this.root.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(localFocusKey)}"]`)?.focus({preventScroll:true});
    if(keepFocus&&focusKey){const control=[...this.root.querySelectorAll<HTMLElement>('[data-control]')].filter(node=>node.dataset.control===focusKey.kind&&node.dataset.siid===focusKey.siid&&node.dataset.piid===focusKey.piid)[focusKey.index];const target=focusKey.child<0?control:control?.querySelectorAll<HTMLElement>('button,input,select,[tabindex]')[focusKey.child];if(target&&!target.matches(':disabled'))target.focus({preventScroll:true});}
    if(devicePage&&!devicePage.contains(document.activeElement))devicePage.focus({preventScroll:true});
    if(this.settingsOpen&&!this.context&&!this.accountOpen)restoreSettingsView(this.root,this.settingsView);
    const navigationKey=JSON.stringify([this.session?.loggedIn,this.selectedHomeId,this.roomId,this.settingsOpen,this.context?.did,historyKey,devicePage?.className.replace(/\bmotion-\S+/g,'').trim()]);
    if(navigationKey!==this.navigationKey){
      void this.refreshVisibleState();
      if(this.motionFromInteraction&&!devicePage?.querySelector('video')){
        const target=devicePage??this.root.querySelector<HTMLElement>('.settings-page,.home-content,.login-screen');
        if(target)enter(target,'page');
      }
      this.navigationKey=navigationKey;
    }
    const popups=[...this.root.querySelectorAll<HTMLElement>('.account-dialog,.account-menu,.home-menu,.device-context-menu,[role="dialog"]')].filter(node=>node!==devicePage&&!node.querySelector('video'));
    const popupKey=popups.map(node=>node.className).join('|');
    if(this.motionFromInteraction&&popupKey!==this.popupKey)for(const popup of popups)enter(popup,'popup');
    this.popupKey=popupKey;
    this.syncHomeRouterRates();
  }

  private renderLogin(): HTMLElement {
    return loginPage({qrState:this.loginState,qr:this.qr,error:this.loginError,
      startQr:()=>{void this.startLogin();},cancelQr:()=>{void this.cancelLogin();}});
  }

  private async startLogin(): Promise<void> {
    const epoch = ++this.loginEpoch;
    if (this.loginTimer) clearTimeout(this.loginTimer);
    this.qr = undefined; this.loginError = undefined; this.loginState = 'loading'; this.render();
    try {
      const qr = await this.transport.startLogin(this.region);
      if (epoch !== this.loginEpoch) { void this.transport.cancelLogin(qr.attemptId).catch(() => undefined); return; }
      this.qr = qr; this.loginState = 'ready'; this.render();
      this.scheduleLoginPoll(epoch, qr.attemptId);
    } catch (error) {
      if (epoch !== this.loginEpoch) return;
      this.loginState = 'error'; this.loginError = normalizeError(error); this.render();
    }
  }

  private scheduleLoginPoll(epoch: number, attemptId: string): void {
    if(this.disposed)return;
    this.loginTimer = setTimeout(() => { void this.pollLogin(epoch, attemptId); }, 1300);
  }

  private async pollLogin(epoch: number, attemptId: string): Promise<void> {
    if (epoch !== this.loginEpoch || this.loginState !== 'ready') return;
    const expiresAt = this.qr?.expiresAt;
    if (expiresAt && (expiresAt < 1e12 ? expiresAt * 1000 : expiresAt) <= Date.now()) {
      this.loginState = 'expired'; this.render(); void this.transport.cancelLogin(attemptId).catch(() => undefined); return;
    }
    try {
      const result = await this.transport.pollLogin(attemptId);
      if (epoch !== this.loginEpoch) return;
      if (result.status === 'success') {
        const session = result.session ?? await this.transport.session();
        if (epoch !== this.loginEpoch) return;
        if (!session.loggedIn) throw new Error('登录确认尚未完成，请重新获取二维码。');
        this.session = session; this.sessionNotice = undefined; this.qr = undefined; this.loginState = 'idle';
        this.accountProfile=undefined;this.profileError=false;void this.loadAccountProfile();
        ++this.loginEpoch; this.render(); await this.application.load(); await this.loadHomes();
      } else if (result.status === 'expired') { this.loginState = 'expired'; this.render(); }
      else this.scheduleLoginPoll(epoch, attemptId);
    } catch (error) {
      if (epoch !== this.loginEpoch) return;
      const failure = normalizeError(error);
      const expiresAt = this.qr?.expiresAt;
      const stillValid = !!expiresAt && (expiresAt < 1e12 ? expiresAt * 1000 : expiresAt) > Date.now();
      // 网络抖动、长轮询网关断连这类可重试的失败不能把二维码作废：只要二维码还在
      // 有效期内就继续轮询。真正的失效（staleContext，说明后端已丢弃该二维码）才停下来。
      if (failure.retryable && failure.kind !== 'staleContext' && stillValid) {
        this.scheduleLoginPoll(epoch, attemptId);
        return;
      }
      this.loginState = 'error'; this.loginError = failure; this.render();
      void this.transport.cancelLogin(attemptId).catch(() => undefined);
    }
  }

  private async cancelLogin(): Promise<void> {
    ++this.loginEpoch; if (this.loginTimer) clearTimeout(this.loginTimer);
    const attemptId = this.qr?.attemptId;
    this.qr = undefined; this.loginState = 'idle'; this.loginError = undefined; this.render();
    if (attemptId) {
      try { await this.transport.cancelLogin(attemptId); }
      catch (error) { this.loginError = normalizeError(error); this.render(); }
    }
  }

  private retryStartup():void{if(this.startupRetry)clearTimeout(this.startupRetry);if(this.startupIntent==='pending'&&this.application.data?.settings.startupMonitor)this.startupRetry=setTimeout(()=>{if(this.startupIntent==='pending'&&this.session?.loggedIn)void this.loadHomes();},20000);}
  private async maybeStartupMonitor(force=false):Promise<void>{
    const data=this.application.data;if(!data||!this.session?.loggedIn)return;
    force=force||this.startupForced;if(force)this.startupForced=true;
    if(!force&&this.startupIntent!=='pending')return;
    if(!force&&!data.settings.startupMonitor){this.startupIntent='done';return;}
    const target=data.settings.startupHome??(force&&data.scope&&this.selectedHomeId?{scope:data.scope,homeId:this.selectedHomeId}:null);if(!target||target.scope!==data.scope){this.startupIntent='done';this.render();return;}
    if('allHomes' in target){
      this.startupIntent='done';this.startupForced=false;this.preferences.change({operation:'setMonitorAllHomes',value:true});
      await this.beginMonitor(true);return;
    }
    if(this.snapshot?.homeId!==target.homeId){if(force&&this.homes.some(h=>h.id===target.homeId)){this.startupIntent='pending';await this.selectHome(target.homeId);}return;}
    const preferences=this.preferences.view;if(!preferences){this.retryStartup();return;}
    const selected=this.snapshot.devices.filter(d=>monitorEligible(d)&&!preferences.monitor?.excludedDeviceIds.includes(d.did));this.startupIntent='done';this.startupForced=false;if(!selected.length){this.render();return;}
    this.settingsOpen=false;this.clearPanel();this.preferences.change({operation:'setMonitorAllHomes',value:false});await this.beginMonitor(false);
  }
  private async desktopAction(action:string):Promise<void>{
    if(action==='background'){this.inBackground=true;this.syncWindowPolling();return;}
    const wasBackground=this.inBackground;this.inBackground=false;
    if(wasBackground)this.syncWindowPolling();
    if(action==='settings'){this.startupIntent='cancelled';this.settingsView=createSettingsViewState();this.monitorSettingsReturn=undefined;this.settingsOpen=true;this.clearPanel();this.render();await this.application.load();return;}
    if(action==='monitor'){await this.application.load();if(!this.monitorRunning)await this.beginMonitor();return;}
    // 托盘菜单里的「桌面小组件」：先把数据load好再开面板，避免面板里摄像头下拉是空的。
    if(action==='widgets'){await this.application.load();await this.showWidgetGallery();return;}
  }
  private async loadHomes(): Promise<void> {
    const epoch = ++this.homeEpoch;
    this.homesLoading = true; this.homeError = undefined; this.render();
    try {
      const homes = await this.transport.listHomes();
      if (epoch !== this.homeEpoch || !this.session?.loggedIn) return;
      this.homes = homes; this.homesLoading = false; this.render();
      const target=this.application.data?.settings.startupHome;
      const startup=this.startupIntent==='pending'&&this.application.data?.settings.startupMonitor&&target?.scope===this.application.data.scope;
      if(startup&&target&&'homeId' in target&&!homes.some(h=>h.id===target.homeId))this.startupIntent='done';
      const homeId=preferredHome(homes,this.session,this.selectedHomeId,startup&&target&&'homeId' in target?target.homeId:undefined);
      if (homeId) await this.selectHome(homeId);
      else { this.selectedHomeId = ''; this.snapshot = undefined; this.render(); }
    } catch (error) {
      if (epoch !== this.homeEpoch) return;
      this.homesLoading = false; this.homeError = normalizeError(error); this.handleSessionError(this.homeError); this.render();this.retryStartup();
    }
  }

  private pendingHomeChoice?:{session:SessionView;homeId:string};
  private async selectHome(homeId: string, userChoice=false): Promise<void> {
    const epoch = ++this.homeEpoch;
    const session=this.session;
    if(userChoice&&session?.loggedIn)this.pendingHomeChoice={session,homeId};
    else if(this.pendingHomeChoice?.session!==session||this.pendingHomeChoice?.homeId!==homeId)this.pendingHomeChoice=undefined;
    if (this.homeRefreshTimer) clearTimeout(this.homeRefreshTimer);
    this.widgetIntents.clear();this.speakerCards.clear();this.speakerFailures.clear();this.routerCards.clear();this.routerFailures.clear();this.routerRetryAt.clear();this.scaleCardWeights.clear();this.scaleCardFailures.clear();this.selectedHomeId = homeId; this.snapshot = undefined; this.homeBusy = true;
    this.resetLocalView(); this.homeContentLoading = true; this.homeScrollTop=0;
    this.homeError = undefined; this.roomId = '*'; this.clearPanel(); this.render();
    try {
      const snapshot = await this.transport.selectHome(homeId);
      if (epoch !== this.homeEpoch || this.selectedHomeId !== homeId || !session?.loggedIn || this.session!==session) return;
      if (snapshot.homeId !== homeId) throw new Error('家庭返回数据不匹配，请重新选择家庭。');
      if(this.pendingHomeChoice?.session===session&&this.pendingHomeChoice.homeId===homeId){rememberHome(session,homeId);this.pendingHomeChoice=undefined;}
      this.snapshot = snapshot;
      this.households.setAccount(`${this.session?.userId??''}:${this.session?.region??''}`);
      this.sharedRefreshedAt = Date.now();
      void this.households.load();
      this.dashboardPoints = loadPoints(snapshot.homeId);
      this.dashboardEnergy = undefined;
      this.dashboardWater = undefined;
      this.dashboardHistoryFor = undefined;
      this.scenes.connect(snapshot);
      // Only inventory, task membership and local layout gate the first paint.
      // Batched shortcut states update the mounted cards independently.
      await Promise.all([this.scenes.load(),this.loadPreferences()]);
      if(epoch!==this.homeEpoch||this.selectedHomeId!==homeId)return;
      // Split channels need working-mode eligibility to determine membership.
      if(this.preferences.view?.splitSwitches&&snapshot.devices.some(device=>device.controlServiceId!=null))await this.loadHomeCards();
      if(epoch!==this.homeEpoch||this.selectedHomeId!==homeId)return;
      this.homeContentLoading = false; this.homeBusy = false; this.render();
      // 启动阶段 snapshot 还没就绪，采样与云端历史当时都会早退；首页一到就补上。
      this.startGreetingClock();
      this.startDashboardSampling();
      this.startCameraAlerts();
      this.startApplianceAlerts();
      void this.pollSpeakerCards();
      void this.pollRouterCards();
      void this.refreshVisibleState();
      this.scheduleHomeRefresh(); await this.maybeStartupMonitor();
    } catch (error) {
      if (epoch !== this.homeEpoch) return;
      this.homeContentLoading = false; this.homeBusy = false; this.homeError = normalizeError(error); this.handleSessionError(this.homeError); this.render();this.retryStartup();
    }
  }

  private editing(ignoreButtonFocus=false): boolean {
    if(hasOpenDropdown()||this.accountOpen||this.accountMenuOpen||this.homeMenuOpen||this.deviceMenu||this.scenes.pending||this.scenePicker?.open)return true;
    if(this.dispenserView.page!=='home'||this.dispenserView.picker||this.dispenserView.discard||this.dispenserSterilization.pending||this.dispenserSelfCheck.pending)return true;
    if(this.fridgeCommands.pending)return true;
    if(this.airerView.page!=='home'||this.airerCommands.pending)return true;
    if(this.fryerView.draft||this.fryerView.picker||this.fryer.pending||this.cookingEditor.picker||this.cookingEditor.confirmStop||this.cookingEditor.reservation)return true;
    if(this.purifierView.page!=='home'||this.purifierCommands.pending||this.purifierOptions.pending)return true;
    if(this.purifierView.draft||this.purifierCommands.pending)return true;
    if(this.washerRuntimeCommands.pending||this.washerRuntimeConfirmation)return true;
    return !!this.arrangement || this.drag.active || this.settingsOpen || !!this.washerDraft || this.washerCommands.pending || this.preferences.pendingCount>0 || this.controlBusy || this.panelDrafts.size > 0 || !!this.root.querySelector('.device-page [data-interacting="true"]') || document.activeElement instanceof HTMLInputElement&&document.activeElement.type!=='range' || !ignoreButtonFocus&&document.activeElement instanceof HTMLButtonElement;
  }

  private scheduleHomeRefresh(): void {
    if(this.disposed)return;
    this.scheduleVisibleState();
    if (this.homeRefreshTimer) clearTimeout(this.homeRefreshTimer);
    if (this.backgroundPaused() || !this.session?.loggedIn || !this.snapshot || this.sessionNotice) return;
    this.homeRefreshTimer = setTimeout(() => {
      if (this.editing() || this.homeBusy || this.context || this.settingsOpen) this.scheduleHomeRefresh();
      else void this.refreshDevices(true);
    }, 10_000);
  }
  private stateTimer?:ReturnType<typeof setTimeout>;
  private stateDelay=10_000;
  private stateCursor=0;
  private stateViewport='';
  private visibleStateIds():string[]{
    const viewport=this.root.querySelector('.home-screen')?.getBoundingClientRect();
    if(!viewport)return [];
    const ids=new Set<string>();
    for(const node of this.root.querySelectorAll<HTMLElement>('.device-grid > .device-card,.scene-dashboard [data-device-id]')){
      const id=node.dataset.deviceId,bounds=node.getBoundingClientRect();
      if(id&&bounds.bottom>viewport.top&&bounds.top<viewport.bottom&&bounds.right>viewport.left&&bounds.left<viewport.right)ids.add(id);
    }
    return [...ids];
  }
  private async refreshVisibleState(onlyNew=false):Promise<void>{
    const epoch=this.homeEpoch;
    await this.homeCardsRequest?.promise.catch(()=>{});
    if(epoch!==this.homeEpoch||this.disposed)return;
    if(onlyNew&&this.stateViewport===JSON.stringify(this.visibleStateIds()))return;
    clearTimeout(this.stateTimer);this.stateTimer=undefined;
    this.scheduleVisibleState(0);
  }
  private scheduleVisibleState(delay=this.stateDelay):void{
    if(this.stateTimer||this.disposed||this.backgroundPaused()||!this.snapshot||!this.session?.loggedIn||this.sessionNotice||this.context||this.settingsOpen||this.accountOpen)return;
    this.stateTimer=setTimeout(async()=>{
      this.stateTimer=undefined;
      if(this.backgroundPaused()||this.disposed||this.sessionNotice)return;
      try{
        if(!this.context&&!this.settingsOpen&&!this.accountOpen&&!this.drag.active&&!this.sceneDrag.active&&!this.homeContentLoading&&!this.homeCardsRequest){
          const all=this.visibleStateIds(),count=Math.min(all.length,64);
          this.stateViewport=JSON.stringify(all);
          if(count){
            const start=this.stateCursor%all.length;
            const batch=Array.from({length:count},(_,index)=>all[(start+index)%all.length]);
            this.stateCursor=(start+count)%all.length;
            this.scheduleCardPresentations(true);
            await this.loadHomeCards(batch);
          }
        }
        this.stateDelay=10_000;
      }catch{this.stateDelay=Math.min(30000,this.stateDelay*2);}
      finally{this.scheduleVisibleState();}
    },delay);
  }

  private resourcePaused=false;private workPaused=false;private resourceRenderPending=false;private resourceRevisions=new ResourceRevisions();
  private acceptResourceState(state:ResourceState):void{if(!this.resourceRevisions.accept(state))return;this.resourcePaused=!state.visible;this.syncWindowPolling();}
  private backgroundPaused():boolean{return this.resourcePaused||this.monitorMinimized||document.hidden||this.inBackground;}
  private idleReported:boolean|undefined;
  private idleHeartbeat?:ReturnType<typeof setTimeout>;
  private publishFrontendIdle():void{
    if(this.disposed)return;
    if(!isTauri())return;
    if(this.workPaused)this.cameraPlayer?.backgroundPause();
    const background=this.backgroundPaused();
    const idle=background&&![...(this.templateCards?.sessions.values()??[])].some(session=>session.pendingCount)&&!this.homeBusy&&!this.panelLoading&&!this.controlBusy&&!this.pendingDeviceSends&&!this.propertyOps.pendingCount&&!this.homeCardOps.pendingCount&&!this.preferences.pendingCount&&!this.scenes.pending&&!this.cameraPlayer?.blocksSuspension&&!this.washerCommands.pending&&!this.washerRuntimeCommands.pending&&!this.fridgeCommands.pending&&!this.airerCommands.pending&&!this.dispenserCommands.pending&&!this.dispenserSelfCheck.pending&&!this.dispenserSterilization.pending&&!this.purifierCommands.pending&&!this.purifierOptions.pending&&!this.fryer.pending;
    if(background||this.idleReported!==idle){this.idleReported=idle;void invoke('desktop_frontend_idle',{idle}).catch(()=>{if(this.idleReported===idle)this.idleReported=undefined;});}
    clearTimeout(this.idleHeartbeat);this.idleHeartbeat=undefined;
    if(background)this.idleHeartbeat=setTimeout(()=>this.publishFrontendIdle(),idle?2500:1000);
  }
  private syncWindowPolling():void{
    this.scheduleCardPresentations();
    const paused=this.backgroundPaused();
    const resumed=!paused&&this.workPaused;
    if(paused!==this.workPaused){
      this.workPaused=paused;setVisualWorkPaused(this.root,paused);backgroundWork.setPaused(paused);
      this.scenes.setResourcePaused(paused);this.fryer.setResourcePaused(paused);
      if(paused)this.cameraPlayer?.backgroundPause();else this.cameraPlayer?.backgroundResume();
      if(!paused&&this.resourceRenderPending){this.resourceRenderPending=false;this.render();}
    }
    this.publishFrontendIdle();
    if(this.backgroundPaused()){clearTimeout(this.homeRefreshTimer);clearTimeout(this.panelRefreshTimer);clearTimeout(this.stateTimer);this.stateTimer=undefined;}
    else{this.scheduleVisibleState(resumed?0:undefined);this.scheduleHomeRefresh();this.schedulePanelRefresh(resumed);
      // 从后台切回来立刻对一次设备列表：不然要等到下一个 10 秒才看到谁掉线了。
      if(resumed)void this.refreshDevices(true);}
  }

  private observingSterilization():boolean {
    return this.currentDevice()?.model===dispenserModel&&this.dispenserView.page==='sterilization'&&!this.dispenserSterilization.blocked&&!this.dispenserSterilization.confirming&&!this.dispenserCommands.pending&&!this.controlBusy&&this.propertyOps.pendingCount===0;
  }
  private observingSelfCheck():boolean{return this.currentDevice()?.model===dispenserModel&&this.dispenserView.page==='selfcheck'&&!this.dispenserSelfCheck.blocked&&!this.dispenserSelfCheck.confirming&&!this.dispenserCommands.pending&&!this.controlBusy&&this.propertyOps.pendingCount===0;}
  private schedulePanelRefresh(resumed=false): void {
    if(this.disposed)return;
    if (this.panelRefreshTimer) clearTimeout(this.panelRefreshTimer);
    if (this.backgroundPaused() || !this.context || !this.panel || this.sessionNotice || this.settingsOpen || this.accountOpen) return;
    const device=this.currentDevice();
    if(vacuumPageEligible(device,this.panel)||device?.model!==airerModel&&airerPageEligible(device,this.panel))return;
    if(device?.model!==fryerModel&&cookingCategory(this.panel.specType))return;
    const ordinary=!!device&&!dedicatedPage(device.model)&&!washerPageEligible(device,this.panel)&&!cameraPageEligible(device);
    this.panelRefreshTimer = setTimeout(() => {
      if (this.settingsOpen||this.accountOpen||this.editing(this.kitchenCycleView==='runtime')&&!this.observingSterilization()&&!this.observingSelfCheck() || this.washerRuntimeCommands.pending || this.washerRuntimeConfirmation || this.panelLoading || !this.currentDevice()?.online) this.schedulePanelRefresh();
      else void this.readProperties(true,ordinary);
    }, resumed?0:this.curtainMotion.moving||this.observingSelfCheck()||this.observingSterilization()&&this.panel?.dispenser?.status===4?2_000:ordinary?5_000:10_000);
  }

  private async refreshDevices(automatic = false): Promise<void> {
    if (automatic&&this.backgroundPaused() || !this.snapshot || this.homeBusy) return;
    const { homeId, generation } = this.snapshot;
    const epoch = this.homeEpoch;
    this.homeBusy = true; this.homeError = undefined; if (!automatic) this.render();
    try {
      const snapshot = await this.transport.refreshDevices(homeId, generation);
      if (epoch !== this.homeEpoch || this.snapshot?.homeId !== homeId || this.snapshot.generation !== generation) return;
      if (snapshot.homeId !== homeId || snapshot.generation !== generation) throw new Error('家庭数据已变化，请重新选择家庭。');
      const previous=this.snapshot;this.snapshot = snapshot; this.homeBusy = false;
      // 共享设备的在线状态只有账号级目录里才有，跟着首页刷新顺带更新，别太勤。
      const sharedAt=Date.now();
      if(!automatic||sharedAt-this.sharedRefreshedAt>300_000){this.sharedRefreshedAt=sharedAt;void this.households.load();}
      if(!automatic||this.preferences.view?.splitSwitches)void this.loadHomeCards();
      void this.scenes.load();if(this.roomId==='@scenes')void this.scenes.loadEnvironment(this.sceneDevices());
      // 打开着的是共享设备时，它不在当前家庭的设备表里，别把它当「设备已消失」关掉。
      if (this.context && !snapshot.devices.some(device => device.did === this.context?.did) && !this.sharedEntry(this.context.did)) this.clearPanel();
      if (!automatic || !this.editing()) {
        if(!automatic||!this.refreshHomeInventory(previous))this.render();
      }
    } catch (error) {
      if (epoch !== this.homeEpoch) return;
      this.homeBusy = false; this.homeError = normalizeError(error); this.handleSessionError(this.homeError); if (!automatic || !this.editing()) this.render();
    } finally {
      if (epoch === this.homeEpoch) this.scheduleHomeRefresh();
    }
  }

  /** Background inventory reads keep unchanged cards, images and pointer owners mounted.
   * Changed device metadata rebinds that card so permissions/callbacks cannot go stale. */
  private refreshHomeInventory(previous:HomeSnapshot|undefined):boolean {
    if(this.workPaused){this.resourceRenderPending=true;return true;}
    if(!previous||!this.snapshot||this.context||this.settingsOpen||this.accountOpen||this.accountMenuOpen||this.homeMenuOpen||this.deviceMenu||this.arrangement||this.drag.active||this.homeError||this.uiNotice||this.preferencesError||this.preferences.error||previous.orderNotice!==this.snapshot.orderNotice)return false;
    // The scene dashboard has no device grid. Keep its charts mounted during
    // the inventory poll too, rather than falling back to a full workspace render.
    if(this.roomId==='@scenes'&&this.root.querySelector('.home-screen .scene-dashboard')){this.homeCardChanged();return true;}
    const grid=this.root.querySelector<HTMLElement>('.home-screen .device-grid');
    const devices=this.filteredDevices(),monitorActive=this.monitorCardActive();
    if(!grid||(!devices.length&&!monitorActive))return false;
    const unassigned=(snapshot:HomeSnapshot)=>snapshot.devices.some(d=>!d.roomId||!this.currentHome()?.rooms.some(r=>r.id===d.roomId));
    if(unassigned(previous)!==unassigned(this.snapshot))return false;
    const home=grid.closest<HTMLElement>('.home-screen'),scrollTop=home?.scrollTop??0;
    const active=document.activeElement instanceof HTMLElement&&grid.contains(document.activeElement)?document.activeElement:undefined;
    const focusedDid=active?.closest<HTMLElement>('.device-card')?.dataset.deviceId,focusedShortcut=active?.classList.contains('device-shortcut');
    const old=new Map([...grid.children].map(node=>[(node as HTMLElement).dataset.deviceId,node as HTMLElement]));
    const retained=new Set<HTMLElement>();
    // The monitor tile is not a device card and always owns the first cell, so it
    // is grafted in before the device loop and every device shifts right by one.
    const monitor=grid.querySelector<HTMLElement>(':scope > .monitor-card');
    let monitorNode:HTMLElement|undefined;
    if(monitorActive){
      const signature=this.monitorDevices().map(device=>`${device.did}:${device.online?1:0}`).join(',');
      monitorNode=monitor&&this.monitorCardSignature===signature?monitor:this.renderMonitorCard();
      if(monitor&&monitorNode!==monitor)monitor.remove();
    }else monitor?.remove();
    if(monitorNode){
      retained.add(monitorNode);
      if(grid.firstElementChild!==monitorNode)grid.insertBefore(monitorNode,grid.firstElementChild);
    }
    const offset=monitorNode?1:0;
    devices.forEach((device,index)=>{
      const previous=old.get(device.did),signature=JSON.stringify(device);
      const node=previous&&this.homeCardBindings.get(previous)===signature?previous:this.renderDeviceCard(device);
      if(previous&&node!==previous)preserveDeviceArtwork(previous,node);
      retained.add(node);const current=grid.children[index+offset];if(current!==node)grid.insertBefore(node,current??null);
    });
    for(const node of [...grid.children])if(!retained.has(node as HTMLElement))node.remove();
    if(home)home.scrollTop=scrollTop;
    if(active){
      const card=focusedDid?[...grid.children].find(node=>(node as HTMLElement).dataset.deviceId===focusedDid):undefined;
      const replacement=(focusedShortcut?card?.querySelector<HTMLElement>('.device-shortcut:not(:disabled)'):undefined)??card?.querySelector<HTMLElement>('.device-card-open');
      const target=active.isConnected?active:replacement??grid.parentElement;
      if(target&&document.activeElement!==target)target.focus({preventScroll:true});
    }
    sizeDeviceGrid(grid,this.gridOrder(devices.map(d=>d.did)));this.syncHomeRouterRates();this.homeCardChanged();return true;
  }

  private renderWorkspace(): HTMLElement {
    this.scenesView.dispose();
    if(this.settingsOpen)return settingsPage({application:{card:(category,view)=>this.application.card(category,view,this.homes,this.selectedHomeId)},homeAvailable:!!this.session?.loggedIn&&!!this.selectedHomeId,changed:()=>this.render(),view:this.settingsView,homeName:this.currentHome()?.name??'',devices:this.snapshot?.devices??[],monitorCatalog:this.monitorCatalog,preferences:this.preferences.view?{...this.preferences.view,monitor:{enabled:this.monitorRunning,excludedDeviceIds:this.preferences.view.monitor?.excludedDeviceIds??[]}}:undefined,loading:this.preferencesLoading,pending:this.preferences.pendingCount>0,error:this.preferencesError??this.preferences.error,
      back:()=>leave(this.root.querySelector('.settings-page'),()=>{++this.monitorStartEpoch;this.settingsOpen=false;this.render();}),retry:()=>{void this.loadPreferences();},change:change=>this.changePreferences(change),artwork:device=>this.deviceArtwork(device)});
    const devices = visibleHomeDevices(this.snapshot?.devices ?? [], !!this.preferences.view?.splitSwitches);
    const main = element('main', 'home-screen');
    let afterScroll:ReturnType<typeof setTimeout>|undefined;
    main.addEventListener('scroll',()=>{
      clearTimeout(afterScroll);
      afterScroll=setTimeout(()=>{
        if(main.isConnected&&!this.context&&!this.drag.active&&!this.sceneDrag.active)void this.refreshVisibleState(true);
      },180);
    },{passive:true});
    main.dataset.homeCardsReady=String(!!this.homeCards);main.dataset.quickPending=String(this.homeCardOps.pendingCount+this.propertyOps.pendingCount);
    main.inert=!!this.context;
    main.dataset.localPending=String(this.preferences.pendingCount);main.dataset.localPreferencesReady=String(!!this.preferences.view);
    const top = element('div', 'home-topbar');
    // 桌面端头像已挪到标题栏左侧：点它直接展开家庭切换，不再弹账号菜单（设置/小组件仍在标题栏按钮上）。
    const titleHomeBar=!!document.querySelector('.desktop-title-home');
    const account = button('', 'home-account', () => {
      if(titleHomeBar){this.homeMenuOpen=!this.homeMenuOpen;this.accountMenuOpen=false;this.deviceMenu=undefined;this.render();if(this.homeMenuOpen)this.root.querySelector<HTMLButtonElement>('.home-menu .chosen,.home-menu button')?.focus({preventScroll:true});return;}
      this.accountMenuOpen=!this.accountMenuOpen;this.homeMenuOpen=false;this.deviceMenu=undefined;this.render();if(this.accountMenuOpen)this.root.querySelector<HTMLButtonElement>('.account-menu button')?.focus({preventScroll:true});
    });
    account.setAttribute('aria-label',titleHomeBar?'切换家庭':'小米账号');
    account.setAttribute('aria-haspopup','menu');
    if(titleHomeBar){account.setAttribute('aria-expanded',String(this.homeMenuOpen));if(this.homeMenuOpen)account.setAttribute('aria-controls','home-switcher-menu');}
    else{account.setAttribute('aria-expanded',String(this.accountMenuOpen));if(this.accountMenuOpen)account.setAttribute('aria-controls','account-actions-menu');}
    if(this.profileError)account.setAttribute('aria-description','账号资料暂时不可用');
    account.append(this.accountAvatar('home-account-avatar'));
    // 桌面标题栏：头像和家庭名合并成一个下拉胶囊，不显示家庭名汉字，点头像展开家庭选择。
    if(titleHomeBar)account.append(officialIcon('home:dropdown'));
    const picker = button(this.currentHome()?.name ?? (this.homesLoading ? '正在加载家庭' : '我的家庭'), 'home-title', () => { this.homeMenuOpen = !this.homeMenuOpen; this.render();if(this.homeMenuOpen)this.root.querySelector<HTMLButtonElement>('.home-menu .chosen,.home-menu button')?.focus({preventScroll:true}); });
    picker.append(officialIcon('home:dropdown'));picker.setAttribute('aria-haspopup','menu'); picker.setAttribute('aria-expanded', String(this.homeMenuOpen));if(this.homeMenuOpen)picker.setAttribute('aria-controls','home-switcher-menu');
    // 桌面端家庭名已合并到标题栏头像胶囊里，首页顶栏不再重复显示家庭名。
    if(titleHomeBar) picker.hidden = true;
    for(const [trigger,selector]of [[picker,'.home-menu'],[account,titleHomeBar?'.home-menu':'.account-menu']]as const)trigger.addEventListener('keydown',event=>{if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();event.stopPropagation();if(trigger.getAttribute('aria-expanded')!=='true')trigger.click();this.root.querySelector<HTMLButtonElement>(`${selector} .chosen,${selector} button`)?.focus({preventScroll:true});}});
    // 欢迎语右侧只保留头像（已挪到标题栏）；九宫格监控入口按需求去掉。
    const actions = element('div', 'home-actions');
    actions.append(account);
    // 家庭名右边是问候语和日期时钟：秒数每秒走一格，但只换这几段文字，不整页重绘。
    const greeting = element('div', 'home-greeting');
    // 第三行：农历 + 当前电脑所在地区的实时天气（取不到天气就只留农历）。
    const weatherText=this.greetingWeatherText();
    const weatherSep=element('span','home-greeting-sep home-greeting-weather-sep','|');
    const weather=element('span','home-greeting-weather',weatherText);
    weatherSep.hidden=!weatherText;weather.hidden=!weatherText;
    greeting.append(
      element('p', 'home-greeting-hello', element('span', 'home-greeting-word', greetingWord()), element('strong', 'home-greeting-welcome', '欢迎回家')),
      element('p', 'home-greeting-clock', element('span', 'home-greeting-time', clockText()), element('span', 'home-greeting-sep', '|'), element('span', 'home-greeting-date', dateText())),
      element('p', 'home-greeting-extra', element('span', 'home-greeting-lunar', lunarText()), weatherSep, weather),
    );
    top.append(picker,greeting,actions);main.append(top);
    // 桌面端：头像和家庭名挪到标题栏左上角（logo 旁边），和参考布局一致。
    const titleHome=document.querySelector<HTMLElement>('.desktop-title-home');
    if(titleHome){titleHome.hidden=false;titleHome.append(account);}
    if(this.accountMenuOpen)main.append(dropdownMenu({label:'账号菜单',className:'account-menu',id:'account-actions-menu',items:[{value:'widgets',label:'桌面小组件',className:'account-menu-item',focusKey:'account-menu-widgets'},{value:'settings',label:'设置',className:'account-menu-item',focusKey:'account-menu-settings'},{value:'profile',label:'个人信息',className:'account-menu-item',focusKey:'account-menu-profile'}],choose:value=>{this.accountMenuOpen=false;if(value==='widgets'){void this.showWidgetGallery();}else if(value==='settings'){this.settingsView=createSettingsViewState();this.monitorSettingsReturn=undefined;this.settingsOpen=true;}else this.accountOpen=true;this.render();},dismiss:()=>{this.accountMenuOpen=false;this.render();this.root.querySelector<HTMLButtonElement>('.home-account')?.focus({preventScroll:true});}}));
    if(this.homeMenuOpen){
      // 家庭列表还没回来或加载失败时也给一条可点的项，避免下拉框打开是空的（下拉失败也能重试）。
      const homeChoices=this.homes.length
        ? this.homes.map(home=>({value:home.id,label:`${home.name}${home.shared?' · 共享':''}`,selected:home.id===this.selectedHomeId,className:'home-choice',focusKey:`home-choice-${home.id}`}))
        : [{value:'@retry',label:this.homesLoading?'正在加载家庭…':this.homeError?'家庭列表加载失败，点击重试':'暂无可用家庭',className:'home-choice',focusKey:'home-choice-retry'}];
      // 除了切换家庭，同一菜单里也保留账号入口：个人信息 / 登录其他账号。
      const accountEntries=[
        {value:'@profile',label:'个人信息',className:'home-menu-account',focusKey:'home-account-profile'},
        {value:'@login',label:'登录其他账号',className:'home-menu-account',focusKey:'home-account-login'},
      ];
      const homeMenu=dropdownMenu({label:'切换家庭与账号',className:'home-menu',id:'home-switcher-menu',selection:true,items:[...homeChoices,...accountEntries],choose:value=>{
        if(value==='@retry'){void this.loadHomes();return;}
        if(value==='@profile'){this.homeMenuOpen=false;this.accountOpen=true;this.render();return;}
        if(value==='@login'){this.homeMenuOpen=false;void this.logout();return;}
        this.homeMenuOpen=false;void this.selectHome(value,true);
      },dismiss:()=>{this.homeMenuOpen=false;this.render();(document.querySelector<HTMLButtonElement>('.desktop-title-home .home-account')??this.root.querySelector<HTMLButtonElement>('.home-title'))?.focus({preventScroll:true});}});
      const firstAccount=homeMenu.querySelector('.dropdown-item.home-menu-account');
      if(firstAccount)homeMenu.insertBefore(element('div','dropdown-divider'),firstAccount);
      main.append(homeMenu);
    }
    const rooms = element('nav', 'room-tabs'); rooms.setAttribute('aria-label', '房间');
    rooms.append(button('场景',`room-tab${this.roomId==='@scenes'?' active':''}`,()=>{this.roomId='@scenes';this.render();void this.scenes.load();void this.scenes.loadEnvironment(this.sceneDevices());}));
    rooms.append(button('全屋', `room-tab${this.roomId === '*' ? ' active' : ''}`, () => { this.roomId = '*'; this.render(); }));
    // 第三方智能（海尔智家、美的美居等）紧跟「全屋」之后，和房间标签放在同一排，不用横向滚动就能看到。
    rooms.append(button('第三方智能', `room-tab${this.roomId === '@third-party' ? ' active' : ''}`, () => { this.roomId = '@third-party'; this.thirdPartyDeviceId=undefined; this.thirdPartyProvider=undefined; void this.loadHaier(true); void this.loadMidea(true); void this.loadEzviz(true); void this.loadLanCameras(true); void this.loadDaikin(true); void this.loadGree(true); void this.loadTclAc(true); void this.loadNarwal(true); void this.loadPanasonicTv(true); this.render(); }));
    for (const room of orderedRooms(this.currentHome()?.rooms ?? [], this.snapshot?.order)) rooms.append(button(room.name, `room-tab${this.roomId === room.id ? ' active' : ''}`, () => { this.roomId = room.id; this.render(); }));
    if (devices.some(device => !device.roomId || !this.currentHome()?.rooms.some(room => room.id === device.roomId))) rooms.append(button('未分配', `room-tab${this.roomId === '?' ? ' active' : ''}`, () => { this.roomId = '?'; this.render(); }));
    // 共享设备作为独立标签放在房间栏末尾，和房间标签同款样式。
    // 点进去只看别人共享过来的设备，全屋视图仍会把它们并进网格一起显示。
    const sharedCount=this.sharedMap().size;
    if(sharedCount)rooms.append(button('共享设备', `room-tab${this.roomId === '@shared' ? ' active' : ''}`, () => { this.roomId = '@shared'; this.render(); }));
    bindScrollStrip(rooms);main.append(rooms);
    const content = element('div', 'home-content');
    content.tabIndex=0;content.setAttribute('aria-label',this.roomId==='@scenes'?'家庭场景':'设备列表');
    if(this.roomId!=='@third-party'&&this.snapshot&&this.preferences.view&&!this.homeContentLoading)content.append(this.renderSceneShortcuts());
    if(this.roomId!=='@scenes'&&this.roomId!=='@third-party'&&this.snapshot&&!this.homeContentLoading){const board=this.dashboardView();if(board)content.append(board);}
    if (this.sessionNotice) {
      const box = notice({ tone: 'error', title: '登录已失效', message: this.sessionNotice.message }); box.append(button('重新登录', 'button button-small button-secondary', () => { void this.logout(); })); content.append(box);
    }
    if (this.homeError && !this.sessionNotice) {
      const box = notice({ tone: 'error', title: this.homeError.message });
      if (this.homeError.retryable) box.append(button('重试', 'button button-small button-secondary', () => { if (this.selectedHomeId) void this.selectHome(this.selectedHomeId); else void this.loadHomes(); })); content.append(box);
    }
    if (this.uiNotice) content.append(notice(this.uiNotice));
    const preferenceError=this.preferencesError??this.preferences.error;
    if(preferenceError){const box=notice({tone:'error',title:preferenceError.message});box.append(button('重试','button button-small button-secondary',()=>{void this.loadPreferences();}));content.append(box);}
    if (this.snapshot?.orderNotice) content.append(notice({ tone: 'warning', title: this.snapshot.orderNotice }));
    if (this.homesLoading || this.homeContentLoading || (this.homeBusy && !this.snapshot) || this.preferencesLoading) content.append(loading(this.homesLoading?'正在获取家庭…':this.homeContentLoading?'正在加载家庭…':this.preferencesLoading?'正在读取本地设置…':'正在获取设备…'));
    else if (!this.homes.length && !this.homeError) {
      const empty = emptyState('暂无可访问的家庭', '请确认米家 App 中同一账号的家庭和共享权限。', 'home'); empty.append(button('重新获取', 'button button-secondary', () => { void this.loadHomes(); }, 'refresh')); content.append(empty);
    } else if (!this.snapshot && this.homeError) content.append(emptyState('暂时无法获取设备', '请重试或切换家庭。'));
    else if (!this.preferences.view && this.snapshot) content.append(emptyState('本地设置未读取','读取设置后显示设备。'));
    else if(this.roomId==='@third-party')content.append(this.renderThirdParty());
    else if(this.roomId==='@scenes')content.append(this.renderHomeScenes());
    else if (!this.filteredDevices().length && !this.monitorCardActive()) content.append(emptyState('暂无设备','可切换房间，或在设置中查看隐藏的设备。',null));
    else {
      const grid = element('div', 'device-grid');
      queueMicrotask(()=>sizeDeviceGrid(grid,this.arrangementGridOrder(this.filteredDevices().map(device=>device.did))));
      // 监控卡固定排在第一格，所以先落它，设备从第二格开始排。
      if(this.monitorCardActive())grid.append(this.renderMonitorCard());
      for (const device of this.filteredDevices()) grid.append(this.renderDeviceCard(device));
      content.append(grid);
      // 共享设备已经并进上面的卡片网格；共享页/全屋在目录读取失败时才提示一下。
      if((this.roomId==='*'||this.roomId==='@shared')&&!this.sharedMap().size&&this.households.error)content.append(sharedDevicesError(this.households.error,()=>void this.households.load(true)));
    }
    main.append(content);
    return main;
  }

  /** 第三方智能 · 海尔智家：读取快照、登录/退出、刷新与控制。 */
  private async loadHaier(force=false):Promise<void>{
    if(!isTauri()||this.haierLoading||this.disposed)return;
    this.haierLoading=true;
    try{
      const next=await haierSnapshotApi();
      const changed=JSON.stringify(next)!==JSON.stringify(this.haier);
      this.haier=next;
      if(changed&&this.roomId==='@third-party'&&!this.context&&!this.settingsOpen&&!this.accountOpen&&!this.arrangement)this.render();
    }catch{/* 第三方设备读取失败不影响米家首页。 */}
    finally{this.haierLoading=false;}
    if(force&&this.roomId==='@third-party'&&!this.haier&&!this.context)this.render();
  }
  private async haierLogin(phone:string,password:string):Promise<void>{
    if(this.haierBusy)return;
    if(!phone||!password){this.haierError='请输入海尔账号手机号和密码。';this.render();return;}
    this.haierBusy=true;this.haierError=undefined;this.render();
    try{this.haier=await haierLoginApi(phone,password);if(this.haier.error)this.haierError=this.haier.error;}
    catch(error){this.haierError=normalizeError(error).message;}
    finally{this.haierBusy=false;this.render();}
  }
  private async haierLogout():Promise<void>{
    if(this.haierBusy)return;
    this.haierBusy=true;this.haierError=undefined;this.thirdPartyDeviceId=undefined;this.render();
    try{this.haier=await haierLogoutApi();}
    catch(error){this.haierError=normalizeError(error).message;}
    finally{this.haierBusy=false;this.render();}
  }
  private haierRefresh():void{
    if(this.haierBusy)return;
    this.haierBusy=true;this.haierError=undefined;this.render();
    void haierRefreshApi().then(next=>{this.haier=next;if(next.error)this.haierError=next.error;})
      .catch(error=>{this.haierError=normalizeError(error).message;})
      .finally(()=>{this.haierBusy=false;this.render();});
  }
  private async haierControl(deviceId:string,values:Record<string,unknown>):Promise<void>{
    if(this.haierBusy)return;
    this.haierBusy=true;this.haierError=undefined;this.render();
    try{
      await haierSetApi(deviceId,values);
      // 网关下发后稍等一下再拉一次快照，让界面拿到设备确认后的状态。
      await new Promise(resolve=>setTimeout(resolve,700));
      this.haier=await haierRefreshApi();if(this.haier.error)this.haierError=this.haier.error;
    }catch(error){this.haierError=normalizeError(error).message;}
    finally{this.haierBusy=false;this.render();}
  }
  private thirdPartyHost(){
    return {
      snapshot:()=>this.haier,loading:()=>this.haierLoading,busy:()=>this.haierBusy,error:()=>this.haierError,
      login:(phone:string,password:string)=>this.haierLogin(phone,password),
      logout:()=>this.haierLogout(),refresh:()=>this.haierRefresh(),
      control:(deviceId:string,values:Record<string,unknown>)=>this.haierControl(deviceId,values),
      openDevice:(id:string)=>{this.thirdPartyDeviceId=id;this.thirdPartyProvider='haier';this.render();},
      closeDevice:()=>{this.thirdPartyDeviceId=undefined;this.thirdPartyProvider=undefined;this.render();},
    };
  }
  /** 第三方智能 · 萤石 EZVIZ：读取快照、登录/验证码、退出与刷新。 */
  private async loadEzviz(force=false):Promise<void>{
    if(!isTauri()||this.ezvizLoading||this.disposed)return;
    this.ezvizLoading=true;
    try{
      const next=await ezvizSnapshotApi();
      const changed=JSON.stringify(next)!==JSON.stringify(this.ezviz);
      this.ezviz=next;
      if(changed&&this.roomId==='@third-party'&&!this.context&&!this.settingsOpen&&!this.accountOpen&&!this.arrangement)this.render();
    }catch{/* 萤石账号读取失败不影响其他设备。 */}
    finally{this.ezvizLoading=false;}
    if(force&&this.roomId==='@third-party'&&!this.ezviz&&!this.context)this.render();
  }
  private async ezvizLogin(account:string,password:string,code?:string):Promise<void>{
    if(this.ezvizBusy)return;
    if(!account||!password){this.ezvizError='请输入萤石账号和密码。';this.render();return;}
    this.ezvizBusy=true;this.ezvizError=undefined;this.render();
    try{
      const next=await ezvizLoginApi(account,password,code);
      this.ezviz=next;if(next.error)this.ezvizError=next.error;
    }catch(error){
      this.ezvizError=normalizeError(error).message;
      try{this.ezviz=await ezvizSnapshotApi();}catch{/* 保留错误提示。 */}
    }
    finally{this.ezvizBusy=false;this.render();}
  }
  private async ezvizSendCode():Promise<void>{
    if(this.ezvizBusy)return;
    this.ezvizBusy=true;this.ezvizError=undefined;this.render();
    try{this.ezviz=await ezvizSendCodeApi();if(this.ezviz.error)this.ezvizError=this.ezviz.error;}
    catch(error){this.ezvizError=normalizeError(error).message;}
    finally{this.ezvizBusy=false;this.render();}
  }
  private async ezvizLogout():Promise<void>{
    if(this.ezvizBusy)return;
    this.ezvizBusy=true;this.ezvizError=undefined;
    if(this.thirdPartyProvider==='ezviz'){this.thirdPartyDeviceId=undefined;this.thirdPartyProvider=undefined;}
    this.render();
    try{this.ezviz=await ezvizLogoutApi();}
    catch(error){this.ezvizError=normalizeError(error).message;}
    finally{this.ezvizBusy=false;this.render();}
  }
  private ezvizRefresh():void{
    if(this.ezvizBusy)return;
    this.ezvizBusy=true;this.ezvizError=undefined;this.render();
    void ezvizRefreshApi().then(next=>{this.ezviz=next;if(next.error)this.ezvizError=next.error;})
      .catch(error=>{this.ezvizError=normalizeError(error).message;})
      .finally(()=>{this.ezvizBusy=false;this.render();});
  }
  private ezvizHost(){
    return {
      snapshot:()=>this.ezviz,loading:()=>this.ezvizLoading,busy:()=>this.ezvizBusy,error:()=>this.ezvizError,
      login:(account:string,password:string,code?:string)=>this.ezvizLogin(account,password,code),
      sendCode:()=>this.ezvizSendCode(),logout:()=>this.ezvizLogout(),refresh:()=>this.ezvizRefresh(),
      openDevice:(id:string)=>{this.thirdPartyDeviceId=id;this.thirdPartyProvider='ezviz';this.render();},
      closeDevice:()=>{this.thirdPartyDeviceId=undefined;this.thirdPartyProvider=undefined;this.render();},
    };
  }
  /** 第三方智能 · 萤石/海康局域网摄像头：读取列表、添加、检测、删除与 ONVIF 发现。 */
  private async loadLanCameras(force=false):Promise<void>{
    if(!isTauri()||this.lanCameraLoading||this.disposed)return;
    this.lanCameraLoading=true;
    try{
      const next=await lanCameraSnapshotApi();
      const changed=JSON.stringify(next)!==JSON.stringify(this.lanCameras);
      this.lanCameras=next;
      if(changed&&this.roomId==='@third-party'&&!this.context&&!this.settingsOpen&&!this.accountOpen&&!this.arrangement)this.render();
    }catch{/* 局域网摄像头读取失败不影响其他设备。 */}
    finally{this.lanCameraLoading=false;}
    if(force&&this.roomId==='@third-party'&&!this.lanCameras&&!this.context)this.render();
  }
  private async lanCameraSave(input:{name:string;host:string;port:number;username:string;password:string;streamPath:string;vendor:string}):Promise<void>{
    if(this.lanCameraBusy)return;
    this.lanCameraBusy=true;this.lanCameraError=undefined;this.render();
    try{this.lanCameras=await lanCameraSaveApi(input);if(this.lanCameras.error)this.lanCameraError=this.lanCameras.error;}
    catch(error){this.lanCameraError=normalizeError(error).message;}
    finally{this.lanCameraBusy=false;this.render();}
  }
  private async lanCameraRemove(id:string):Promise<void>{
    if(this.lanCameraBusy)return;
    this.lanCameraBusy=true;this.lanCameraError=undefined;this.render();
    try{this.lanCameras=await lanCameraRemoveApi(id);if(this.lanCameras.error)this.lanCameraError=this.lanCameras.error;}
    catch(error){this.lanCameraError=normalizeError(error).message;}
    finally{this.lanCameraBusy=false;this.render();}
  }
  private async lanCameraProbe(id:string):Promise<void>{
    if(this.lanCameraBusy)return;
    this.lanCameraBusy=true;this.lanCameraError=undefined;this.render();
    try{this.lanCameras=await lanCameraProbeApi(id);if(this.lanCameras.error)this.lanCameraError=this.lanCameras.error;}
    catch(error){this.lanCameraError=normalizeError(error).message;}
    finally{this.lanCameraBusy=false;this.render();}
  }
  private async lanCameraDiscover():Promise<void>{
    if(this.lanCameraBusy)return;
    this.lanCameraBusy=true;this.lanCameraError=undefined;this.render();
    try{this.lanCameraDiscovered=await lanCameraDiscoverApi();if(!this.lanCameraDiscovered.length)this.lanCameraError='未发现局域网内的 ONVIF 设备，可手动填写 IP 添加。';}
    catch(error){this.lanCameraError=normalizeError(error).message;}
    finally{this.lanCameraBusy=false;this.render();}
  }
  private lanCameraHost(){
    return {
      snapshot:()=>this.lanCameras,loading:()=>this.lanCameraLoading,busy:()=>this.lanCameraBusy,error:()=>this.lanCameraError,
      discovered:()=>this.lanCameraDiscovered,
      save:(input:{name:string;host:string;port:number;username:string;password:string;streamPath:string;vendor:string})=>this.lanCameraSave(input),
      remove:(id:string)=>this.lanCameraRemove(id),probe:(id:string)=>this.lanCameraProbe(id),
      discover:()=>this.lanCameraDiscover(),
    };
  }
  /** 第三方智能 · 大金空调：局域网直连的状态读取与控制。 */
  private async loadDaikin(force=false):Promise<void>{
    if(!isTauri()||this.daikinLoading||this.disposed)return;
    this.daikinLoading=true;
    try{
      const next=await daikinSnapshotApi();
      const changed=JSON.stringify(next)!==JSON.stringify(this.daikin);
      this.daikin=next;
      if(changed&&this.roomId==='@third-party'&&!this.context&&!this.settingsOpen&&!this.accountOpen&&!this.arrangement)this.render();
    }catch{/* 大金空调读取失败不影响米家首页。 */}
    finally{this.daikinLoading=false;}
    if(force&&this.roomId==='@third-party'&&!this.daikin&&!this.context)this.render();
  }
  private async daikinRefresh():Promise<void>{
    if(this.daikinBusy)return;
    this.daikinBusy=true;this.daikinError=undefined;this.render();
    try{const next=await daikinRefreshApi();this.daikin=next;if(next.error)this.daikinError=next.error;}
    catch(error){this.daikinError=normalizeError(error).message;}
    finally{this.daikinBusy=false;this.render();}
  }
  private async daikinDiscover():Promise<void>{
    if(this.daikinBusy)return;
    this.daikinBusy=true;this.daikinError=undefined;this.render();
    try{this.daikinDiscovered=await daikinDiscoverApi();if(!this.daikinDiscovered.length)this.daikinError='未发现局域网内的大金空调，可手动填写 IP 添加。';}
    catch(error){this.daikinError=normalizeError(error).message;}
    finally{this.daikinBusy=false;this.render();}
  }
  private async daikinAdd(host:string,name:string,port?:number):Promise<void>{
    if(this.daikinBusy)return;
    if(!host.trim()){this.daikinError='请输入大金空调的 IP 地址。';this.render();return;}
    this.daikinBusy=true;this.daikinError=undefined;this.render();
    try{this.daikin=await daikinAddApi({host:host.trim(),name:name.trim(),port});this.daikinDiscovered=[];if(this.daikin.error)this.daikinError=this.daikin.error;}
    catch(error){this.daikinError=normalizeError(error).message;}
    finally{this.daikinBusy=false;this.render();}
  }
  private async daikinRemove(id:string):Promise<void>{
    if(this.daikinBusy)return;
    this.daikinBusy=true;this.daikinError=undefined;this.render();
    try{this.daikin=await daikinRemoveApi(id);if(this.daikin.error)this.daikinError=this.daikin.error;}
    catch(error){this.daikinError=normalizeError(error).message;}
    finally{this.daikinBusy=false;this.render();}
  }
  private async daikinControl(id:string,patch:{power?:boolean;mode?:string;target?:number}):Promise<void>{
    if(this.daikinBusy)return;
    this.daikinBusy=true;this.daikinError=undefined;this.render();
    try{this.daikin=await daikinControlApi(id,patch);if(this.daikin.error)this.daikinError=this.daikin.error;}
    catch(error){this.daikinError=normalizeError(error).message;}
    finally{this.daikinBusy=false;this.render();}
  }
  private daikinHost(){
    return {
      snapshot:()=>this.daikin,loading:()=>this.daikinLoading,busy:()=>this.daikinBusy,error:()=>this.daikinError,
      discovered:()=>this.daikinDiscovered,refresh:()=>this.daikinRefresh(),discover:()=>this.daikinDiscover(),
      add:(host:string,name:string,port?:number)=>this.daikinAdd(host,name,port),
      remove:(id:string)=>this.daikinRemove(id),control:(id:string,patch:{power?:boolean;mode?:string;target?:number})=>this.daikinControl(id,patch),
    };
  }
  /** 第三方智能 · 格力空调：局域网直连的状态读取与控制。 */
  private async loadGree(force=false):Promise<void>{
    if(!isTauri()||this.greeLoading||this.disposed)return;
    this.greeLoading=true;
    try{
      const next=await greeSnapshotApi();
      const changed=JSON.stringify(next)!==JSON.stringify(this.gree);
      this.gree=next;
      if(changed&&this.roomId==='@third-party'&&!this.context&&!this.settingsOpen&&!this.accountOpen&&!this.arrangement)this.render();
    }catch{/* 格力空调读取失败不影响米家首页。 */}
    finally{this.greeLoading=false;}
    if(force&&this.roomId==='@third-party'&&!this.gree&&!this.context)this.render();
  }
  private async greeRefresh():Promise<void>{
    if(this.greeBusy)return;
    this.greeBusy=true;this.greeError=undefined;this.render();
    try{const next=await greeRefreshApi();this.gree=next;if(next.error)this.greeError=next.error;}
    catch(error){this.greeError=normalizeError(error).message;}
    finally{this.greeBusy=false;this.render();}
  }
  private async greeDiscover():Promise<void>{
    if(this.greeBusy)return;
    this.greeBusy=true;this.greeError=undefined;this.render();
    try{this.greeDiscovered=await greeDiscoverApi();if(!this.greeDiscovered.length)this.greeError='未发现局域网内的格力空调，可手动填写 IP 添加。';}
    catch(error){this.greeError=normalizeError(error).message;}
    finally{this.greeBusy=false;this.render();}
  }
  private async greeAdd(host:string,name:string,port?:number):Promise<void>{
    if(this.greeBusy)return;
    if(!host.trim()){this.greeError='请输入格力空调的 IP 地址。';this.render();return;}
    this.greeBusy=true;this.greeError=undefined;this.render();
    try{this.gree=await greeAddApi({host:host.trim(),name:name.trim(),port});this.greeDiscovered=[];if(this.gree.error)this.greeError=this.gree.error;}
    catch(error){this.greeError=normalizeError(error).message;}
    finally{this.greeBusy=false;this.render();}
  }
  private async greeRemove(id:string):Promise<void>{
    if(this.greeBusy)return;
    this.greeBusy=true;this.greeError=undefined;this.render();
    try{this.gree=await greeRemoveApi(id);if(this.gree.error)this.greeError=this.gree.error;}
    catch(error){this.greeError=normalizeError(error).message;}
    finally{this.greeBusy=false;this.render();}
  }
  private async greeControl(id:string,patch:{power?:boolean;mode?:string;target?:number}):Promise<void>{
    if(this.greeBusy)return;
    this.greeBusy=true;this.greeError=undefined;this.render();
    try{this.gree=await greeControlApi(id,patch);if(this.gree.error)this.greeError=this.gree.error;}
    catch(error){this.greeError=normalizeError(error).message;}
    finally{this.greeBusy=false;this.render();}
  }
  private greeHost(){
    return {
      snapshot:()=>this.gree,loading:()=>this.greeLoading,busy:()=>this.greeBusy,error:()=>this.greeError,
      discovered:()=>this.greeDiscovered,refresh:()=>this.greeRefresh(),discover:()=>this.greeDiscover(),
      add:(host:string,name:string,port?:number)=>this.greeAdd(host,name,port),
      remove:(id:string)=>this.greeRemove(id),control:(id:string,patch:{power?:boolean;mode?:string;target?:number})=>this.greeControl(id,patch),
    };
  }
  /** 第三方智能 · TCL 空调：局域网传统 UDP 协议的状态读取与控制。 */
  private async loadTclAc(force=false):Promise<void>{
    if(!isTauri()||this.tclAcLoading||this.disposed)return;
    this.tclAcLoading=true;
    try{
      const next=await tclAcSnapshotApi();
      const changed=JSON.stringify(next)!==JSON.stringify(this.tclAc);
      this.tclAc=next;
      if(changed&&this.roomId==='@third-party'&&!this.context&&!this.settingsOpen&&!this.accountOpen&&!this.arrangement)this.render();
    }catch{/* TCL 空调读取失败不影响米家首页。 */}
    finally{this.tclAcLoading=false;}
    if(force&&this.roomId==='@third-party'&&!this.tclAc&&!this.context)this.render();
  }
  private async tclAcRefresh():Promise<void>{
    if(this.tclAcBusy)return;
    this.tclAcBusy=true;this.tclAcError=undefined;this.render();
    try{const next=await tclAcRefreshApi();this.tclAc=next;if(next.error)this.tclAcError=next.error;}
    catch(error){this.tclAcError=normalizeError(error).message;}
    finally{this.tclAcBusy=false;this.render();}
  }
  private async tclAcDiscover():Promise<void>{
    if(this.tclAcBusy)return;
    this.tclAcBusy=true;this.tclAcError=undefined;this.render();
    try{this.tclAcDiscovered=await tclAcDiscoverApi();if(!this.tclAcDiscovered.length)this.tclAcError='未发现局域网内的 TCL 空调，可手动填写 IP 添加。';}
    catch(error){this.tclAcError=normalizeError(error).message;}
    finally{this.tclAcBusy=false;this.render();}
  }
  private async tclAcAdd(host:string,name:string,port?:number):Promise<void>{
    if(this.tclAcBusy)return;
    if(!host.trim()){this.tclAcError='请输入 TCL 空调的 IP 地址。';this.render();return;}
    this.tclAcBusy=true;this.tclAcError=undefined;this.render();
    try{this.tclAc=await tclAcAddApi({host:host.trim(),name:name.trim(),port});this.tclAcDiscovered=[];if(this.tclAc.error)this.tclAcError=this.tclAc.error;}
    catch(error){this.tclAcError=normalizeError(error).message;}
    finally{this.tclAcBusy=false;this.render();}
  }
  private async tclAcRemove(id:string):Promise<void>{
    if(this.tclAcBusy)return;
    this.tclAcBusy=true;this.tclAcError=undefined;this.render();
    try{this.tclAc=await tclAcRemoveApi(id);if(this.tclAc.error)this.tclAcError=this.tclAc.error;}
    catch(error){this.tclAcError=normalizeError(error).message;}
    finally{this.tclAcBusy=false;this.render();}
  }
  private async tclAcControl(id:string,patch:{power?:boolean;mode?:string;target?:number}):Promise<void>{
    if(this.tclAcBusy)return;
    this.tclAcBusy=true;this.tclAcError=undefined;this.render();
    try{this.tclAc=await tclAcControlApi(id,patch);if(this.tclAc.error)this.tclAcError=this.tclAc.error;}
    catch(error){this.tclAcError=normalizeError(error).message;}
    finally{this.tclAcBusy=false;this.render();}
  }
  private tclAcHost(){
    return {
      snapshot:()=>this.tclAc,loading:()=>this.tclAcLoading,busy:()=>this.tclAcBusy,error:()=>this.tclAcError,
      discovered:()=>this.tclAcDiscovered,refresh:()=>this.tclAcRefresh(),discover:()=>this.tclAcDiscover(),
      add:(host:string,name:string,port?:number)=>this.tclAcAdd(host,name,port),
      remove:(id:string)=>this.tclAcRemove(id),control:(id:string,patch:{power?:boolean;mode?:string;target?:number})=>this.tclAcControl(id,patch),
    };
  }
  /** 第三方智能 · 云鲸扫地机器人：读取电量/状态并下发暂停、回充等本地命令。 */
  private async loadNarwal(_force=false):Promise<void>{
    if(!isTauri()||this.narwalLoading||this.disposed)return;
    this.narwalLoading=true;
    try{
      const next=await narwalSnapshotApi();
      const changed=JSON.stringify(next)!==JSON.stringify(this.narwal);
      this.narwal=next;
      if(changed&&this.roomId==='@third-party'&&!this.context&&!this.settingsOpen&&!this.accountOpen&&!this.arrangement)this.render();
    }catch{/* 云鲸读取失败不影响米家首页。 */}
    finally{this.narwalLoading=false;}
  }
  private async narwalRefresh():Promise<void>{
    if(this.narwalBusy)return;
    this.narwalBusy=true;this.narwalError=undefined;this.render();
    try{const next=await narwalRefreshApi();this.narwal=next;if(next.error)this.narwalError=next.error;}
    catch(error){this.narwalError=normalizeError(error).message;}
    finally{this.narwalBusy=false;this.render();}
  }
  private async narwalAdd(host:string,name:string,port?:number):Promise<void>{
    if(this.narwalBusy)return;
    if(!host.trim()){this.narwalError='请输入云鲸机器人的 IP 地址。';this.render();return;}
    this.narwalBusy=true;this.narwalError=undefined;this.render();
    try{this.narwal=await narwalAddApi({host:host.trim(),name:name.trim(),port});if(this.narwal.error)this.narwalError=this.narwal.error;}
    catch(error){this.narwalError=normalizeError(error).message;}
    finally{this.narwalBusy=false;this.render();}
  }
  private async narwalRemove(id:string):Promise<void>{
    if(this.narwalBusy)return;
    this.narwalBusy=true;this.narwalError=undefined;this.render();
    try{this.narwal=await narwalRemoveApi(id);if(this.narwal.error)this.narwalError=this.narwal.error;}
    catch(error){this.narwalError=normalizeError(error).message;}
    finally{this.narwalBusy=false;this.render();}
  }
  private async narwalControl(id:string,action:'start'|'pause'|'resume'|'dock'|'locate'|'stop'):Promise<void>{
    if(this.narwalBusy)return;
    this.narwalBusy=true;this.narwalError=undefined;this.render();
    try{this.narwal=await narwalControlApi(id,action);if(this.narwal.error)this.narwalError=this.narwal.error;}
    catch(error){this.narwalError=normalizeError(error).message;}
    finally{this.narwalBusy=false;this.render();}
  }
  private narwalHost(){
    return {
      snapshot:()=>this.narwal,loading:()=>this.narwalLoading,busy:()=>this.narwalBusy,error:()=>this.narwalError,
      refresh:()=>this.narwalRefresh(),add:(host:string,name:string,port?:number)=>this.narwalAdd(host,name,port),
      remove:(id:string)=>this.narwalRemove(id),control:(id:string,action:'start'|'pause'|'resume'|'dock'|'locate'|'stop')=>this.narwalControl(id,action),
    };
  }
  /** 第三方智能 · 松下电视（VIERA）：读取音量/在线状态并发送本地 SOAP 控制。 */
  private async loadPanasonicTv(_force=false):Promise<void>{
    if(!isTauri()||this.panasonicTvLoading||this.disposed)return;
    this.panasonicTvLoading=true;
    try{
      const next=await panasonicTvSnapshotApi();
      const changed=JSON.stringify(next)!==JSON.stringify(this.panasonicTv);
      this.panasonicTv=next;
      if(changed&&this.roomId==='@third-party'&&!this.context&&!this.settingsOpen&&!this.accountOpen&&!this.arrangement)this.render();
    }catch{/* 松下电视读取失败不影响米家首页。 */}
    finally{this.panasonicTvLoading=false;}
  }
  private async panasonicTvRefresh():Promise<void>{
    if(this.panasonicTvBusy)return;
    this.panasonicTvBusy=true;this.panasonicTvError=undefined;this.render();
    try{const next=await panasonicTvRefreshApi();this.panasonicTv=next;if(next.error)this.panasonicTvError=next.error;}
    catch(error){this.panasonicTvError=normalizeError(error).message;}
    finally{this.panasonicTvBusy=false;this.render();}
  }
  private async panasonicTvAdd(host:string,name:string,port?:number):Promise<void>{
    if(this.panasonicTvBusy)return;
    if(!host.trim()){this.panasonicTvError='请输入松下电视的 IP 地址。';this.render();return;}
    this.panasonicTvBusy=true;this.panasonicTvError=undefined;this.render();
    try{this.panasonicTv=await panasonicTvAddApi({host:host.trim(),name:name.trim(),port});if(this.panasonicTv.error)this.panasonicTvError=this.panasonicTv.error;}
    catch(error){this.panasonicTvError=normalizeError(error).message;}
    finally{this.panasonicTvBusy=false;this.render();}
  }
  private async panasonicTvRemove(id:string):Promise<void>{
    if(this.panasonicTvBusy)return;
    this.panasonicTvBusy=true;this.panasonicTvError=undefined;this.render();
    try{this.panasonicTv=await panasonicTvRemoveApi(id);if(this.panasonicTv.error)this.panasonicTvError=this.panasonicTv.error;}
    catch(error){this.panasonicTvError=normalizeError(error).message;}
    finally{this.panasonicTvBusy=false;this.render();}
  }
  private async panasonicTvControl(id:string,action:PanasonicTvAction,value?:number):Promise<void>{
    if(this.panasonicTvBusy)return;
    this.panasonicTvBusy=true;this.panasonicTvError=undefined;this.render();
    try{this.panasonicTv=await panasonicTvControlApi(id,action,value);if(this.panasonicTv.error)this.panasonicTvError=this.panasonicTv.error;}
    catch(error){this.panasonicTvError=normalizeError(error).message;}
    finally{this.panasonicTvBusy=false;this.render();}
  }
  private panasonicTvHost(){
    return {
      snapshot:()=>this.panasonicTv,loading:()=>this.panasonicTvLoading,busy:()=>this.panasonicTvBusy,error:()=>this.panasonicTvError,
      refresh:()=>this.panasonicTvRefresh(),add:(host:string,name:string,port?:number)=>this.panasonicTvAdd(host,name,port),
      remove:(id:string)=>this.panasonicTvRemove(id),control:(id:string,action:PanasonicTvAction,value?:number)=>this.panasonicTvControl(id,action,value),
    };
  }
  /** 第三方智能 · 美的美居：读取快照、登录/退出、刷新与控制。 */
  private async loadMidea(force=false):Promise<void>{
    if(!isTauri()||this.mideaLoading||this.disposed)return;
    this.mideaLoading=true;
    try{
      const next=await mideaSnapshotApi();
      const changed=JSON.stringify(next)!==JSON.stringify(this.midea);
      this.midea=next;
      if(changed&&this.roomId==='@third-party'&&!this.context&&!this.settingsOpen&&!this.accountOpen&&!this.arrangement)this.render();
    }catch{/* 美的设备读取失败不影响米家首页。 */}
    finally{this.mideaLoading=false;}
    if(force&&this.roomId==='@third-party'&&!this.midea&&!this.context)this.render();
  }
  private async mideaLogin(username:string,password:string):Promise<void>{
    if(this.mideaBusy)return;
    if(!username||!password){this.mideaError='请输入美的美居账号和密码。';this.render();return;}
    this.mideaBusy=true;this.mideaError=undefined;this.render();
    try{this.midea=await mideaLoginApi(username,password);if(this.midea.error&&!this.midea.devices.some(d=>d.online))this.mideaError=this.midea.error;}
    catch(error){this.mideaError=normalizeError(error).message;}
    finally{this.mideaBusy=false;this.render();}
  }
  private async mideaLogout():Promise<void>{
    if(this.mideaBusy)return;
    this.mideaBusy=true;this.mideaError=undefined;
    if(this.thirdPartyProvider==='midea'){this.thirdPartyDeviceId=undefined;this.thirdPartyProvider=undefined;}
    this.render();
    try{this.midea=await mideaLogoutApi();}
    catch(error){this.mideaError=normalizeError(error).message;}
    finally{this.mideaBusy=false;this.render();}
  }
  private mideaRefresh():void{
    if(this.mideaBusy)return;
    this.mideaBusy=true;this.mideaError=undefined;this.render();
    void mideaRefreshApi().then(next=>{this.midea=next;if(next.error&&!next.devices.some(d=>d.online))this.mideaError=next.error;})
      .catch(error=>{this.mideaError=normalizeError(error).message;})
      .finally(()=>{this.mideaBusy=false;this.render();});
  }
  /** 美的页面停留时的静默刷新：不显示忙态，避免打断操作。 */
  private async refreshMideaQuiet():Promise<void>{
    if(!isTauri()||this.mideaBusy)return;
    try{const next=await mideaRefreshApi();this.midea=next;}
    catch{/* 静默轮询失败不打扰界面。 */}
  }
  private async mideaControl(deviceId:string,values:Record<string,unknown>):Promise<void>{
    if(this.mideaBusy)return;
    this.mideaBusy=true;this.mideaError=undefined;this.render();
    try{
      const result=await mideaSetApi(deviceId,values);
      if(result)this.midea=result;else this.midea=await mideaSnapshotApi();
    }catch(error){this.mideaError=normalizeError(error).message;}
    finally{this.mideaBusy=false;this.render();}
  }
  private mideaHost(){
    return {
      snapshot:()=>this.midea,loading:()=>this.mideaLoading,busy:()=>this.mideaBusy,error:()=>this.mideaError,
      login:(username:string,password:string)=>this.mideaLogin(username,password),
      logout:()=>this.mideaLogout(),refresh:()=>this.mideaRefresh(),
      control:(deviceId:string,values:Record<string,unknown>)=>this.mideaControl(deviceId,values),
      openDevice:(id:string)=>{this.thirdPartyDeviceId=id;this.thirdPartyProvider='midea';this.render();},
      closeDevice:()=>{this.thirdPartyDeviceId=undefined;this.thirdPartyProvider=undefined;this.render();},
    };
  }
  private renderThirdParty():HTMLElement{
    if(this.thirdPartyDeviceId){
      if(this.thirdPartyProvider==='midea')return mideaDevicePage(this.mideaHost(),this.thirdPartyDeviceId);
      if(this.thirdPartyProvider==='ezviz')return ezvizDevicePage(this.ezvizHost(),this.thirdPartyDeviceId);
      return thirdPartyDevicePage(this.thirdPartyHost(),this.thirdPartyDeviceId);
    }
    return thirdPartyRoom(this.thirdPartyHost(),this.mideaHost(),this.ezvizHost(),this.lanCameraHost(),this.daikinHost(),this.greeHost(),this.tclAcHost(),this.narwalHost(),this.panasonicTvHost());
  }
  private renderAccount(): HTMLElement {
    const box = element('section', 'account-dialog'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', '小米账号');
    const close = button('', 'icon-button', () => leave(box,()=>{this.accountOpen = false; this.render();}), 'close');
    close.dataset.focusKey='account-close';
    const logout = button(this.logoutBusy ? '正在退出…' : '退出登录', 'button button-primary', () => { this.accountOpen = false; void this.logout(); }, 'logout'); logout.disabled = this.logoutBusy;
    logout.dataset.focusKey='account-logout';
    box.append(element('div', 'account-heading', element('h2', '', '小米账号'), close), this.accountAvatar('account-avatar'), element('p','',this.accountProfile?.displayName??'小米用户'),element('p', '', this.session?.userId ? `ID ${this.session.userId}` : '已登录'), element('p', 'field-help', `地区：${regions.find(([value]) => value === this.session?.region)?.[1] ?? this.session?.region}`), logout);
    const backdrop=element('div','modal-backdrop',box);dismissOnBackdrop(backdrop,()=>{if(!this.logoutBusy){this.accountOpen=false;this.render();this.root.querySelector<HTMLButtonElement>('.home-account')?.focus({preventScroll:true});}});
    return backdrop;
  }
  private resetLocalView():void{
    this.disposeCardPresentations();
    this.clearPowerWatch();
    this.homeContentLoading=false;
    this.scenePicker?.close();this.scenePicker=undefined;this.sceneDrag.cancel();
    this.scenes.reset();this.scenesView.dispose();
    this.devicePreviewCache.clear();
    if(this.monitorRunning){this.monitorRunning=false;void api.closeMonitorWindow().catch(()=>{});}++this.monitorStartEpoch;
    this.propertyOps.reset();this.propertyContexts.clear();this.deviceSends.clear();this.confirmedPanels.clear();this.confirmedPanelVersions.clear();this.recentPanel.values.clear();for(const motion of this.curtainMotions.values())motion.reset();this.curtainMotions.clear();this.curtainMotion.reset();this.homeCardsPropertyReadVersion=0;this.operationNoticeRevision=0;
    this.homeCards=undefined;this.homeCardsRequest=undefined;this.homeCardOps.reset();this.homeCardsReadVersion=0;
    this.arrangement=undefined;document.body.classList.remove('home-is-arranging');
    this.drag.cancel();this.deferredRender=false;this.preferences.reset();this.preferencesLoading=false;this.preferencesError=undefined;
    this.settingsOpen=false;this.settingsView=createSettingsViewState();this.monitorSettingsReturn=undefined;this.accountMenuOpen=false;this.deviceMenu=undefined;
  }
  private async loadPreferences():Promise<void>{
    const snapshot=this.snapshot,epoch=this.homeEpoch;
    if(!snapshot||this.preferences.pendingCount)return;
    this.preferences.reset();this.preferencesLoading=true;this.preferencesError=undefined;this.render();
    try{
      const view=await this.transport.homePreferences(snapshot.homeId,snapshot.generation);
      if(epoch!==this.homeEpoch||snapshot.homeId!==this.snapshot?.homeId||snapshot.generation!==this.snapshot?.generation)return;
      this.preferences.reset(view);
    }catch(error){
      if(epoch!==this.homeEpoch||snapshot.homeId!==this.snapshot?.homeId||snapshot.generation!==this.snapshot?.generation)return;
      this.preferencesError=normalizeError(error);this.handleSessionError(this.preferencesError);
    }finally{if(epoch===this.homeEpoch&&snapshot.homeId===this.snapshot?.homeId&&snapshot.generation===this.snapshot?.generation){this.preferencesLoading=false;this.render();}}
  }
  private preferenceChanged(change?:PreferenceChange):void{
    if(change?.operation==='setCardSize'){
      if(change.roomId!==this.roomId&&!this.preferences.error)return;
      if(this.arrangement?.roomId===change.roomId&&this.snapshot?.homeId===this.arrangement.homeId&&this.snapshot.generation===this.arrangement.generation)this.arrangement.sizes[change.did]=cardSizeForRoom(this.preferences.view,change.roomId,change.did);
      const updated=this.updateHomeCardSizes();if(updated&&!this.preferences.error)return;
    }
    this.render();
  }
  /** Size saves update existing cards. Acknowledgements leave their animations intact. */
  private updateHomeCardSizes():boolean{
    const view=this.preferences.view,grid=this.root.querySelector<HTMLElement>('.home-screen .device-grid');
    if(!view||!grid||!this.snapshot||this.renderedHomeId!==this.snapshot.homeId||this.context||this.settingsOpen||this.accountOpen||this.workPaused||this.drag.active||this.sceneDrag.active||!this.arrangement&&this.root.querySelector('.home-screen .notice-error'))return false;
    let changed=false;
    for(const card of grid.querySelectorAll<HTMLElement>(':scope > .device-card')){const size=this.visibleCardSize(card.dataset.deviceId!,view);if(card.dataset.cardSize!==size){card.dataset.cardSize=size;changed=true;}}
    if(changed){sizeDeviceGrid(grid,this.arrangement?.order,true);this.scheduleCardPresentations();}
    return true;
  }
  /** The wall runs in its own window so this page stays usable while it is open. */
  private async beginMonitor(allHomes=this.preferences.view?.monitorAllHomes??false):Promise<void>{
    const epoch=++this.monitorStartEpoch;
    if(this.monitorOpening)return;
    if(allHomes){this.monitorCatalog.setAccount(this.application.data?.scope??null);await this.monitorCatalog.load();if(epoch!==this.monitorStartEpoch)return;if(!this.monitorCatalog.data)return;}
    else if(!this.snapshot)return;
    if(!this.session?.loggedIn||epoch!==this.monitorStartEpoch)return;
    this.monitorOpening=true;
    try{await api.openMonitorWindow();}
    catch(error){if(epoch===this.monitorStartEpoch){const failure=normalizeError(error);this.uiNotice={tone:'error',title:failure.message};this.render();}return;}
    finally{this.monitorOpening=false;}
    if(this.disposed||epoch!==this.monitorStartEpoch)return;
    this.monitorRunning=true;
    if(this.settingsOpen){captureSettingsView(this.root,this.settingsView);this.monitorSettingsReturn=this.settingsView;}else this.monitorSettingsReturn=undefined;
    this.settingsOpen=false;this.clearPanel();this.render();
  }
  private changePreferences(change:PreferenceChange):void{
    if(change.operation==='setMonitorEnabled'){
      if(change.value)void this.beginMonitor();else this.exitMonitor();this.render();return;
    }
    if(change.operation==='setMonitorAllHomes'){++this.monitorStartEpoch;if(change.value)this.monitorCatalog.data=undefined;}
    // 换了温湿度来源就立刻重新取一遍看板历史，别等下一个 5 分钟周期；
    // 同时立刻把卡片右上角的来源名改成新选的设备，不等历史返回。
    if(change.operation==='setClimateDevice'){
      if(this.dashboardHistoryClimateRetry!==undefined)clearTimeout(this.dashboardHistoryClimateRetry);
      this.dashboardHistoryFor=undefined;
      const device=change.did?this.snapshot?.devices.find(candidate=>candidate.did===change.did):undefined;
      this.dashboardClimate={device:change.did?(device?.name??this.dashboardClimate?.device):undefined,manual:!!change.did};
    }
    this.preferencesError=undefined;this.deviceMenu=undefined;this.preferences.change(change);
    if(change.operation==='setClimateDevice'){
      // 后端读取的是已落盘的偏好，等这次写入完成后再取历史，避免拿回旧设备的读数。
      this.dashboardHistoryClimateRetry=setTimeout(()=>{this.dashboardHistoryClimateRetry=undefined;this.dashboardHistoryFor=undefined;void this.loadDashboardHistory(true);},260);
      this.patchDashboard();
    }
  }
  private exitMonitor():void {
    ++this.monitorStartEpoch;if(!this.monitorRunning)return;
    this.monitorRunning=false;
    void api.closeMonitorWindow().catch(()=>{});
    this.settingsView=this.monitorSettingsReturn??createSettingsViewState('monitor');this.monitorSettingsReturn=undefined;this.settingsOpen=!this.context;
    this.render();
  }
  private beginArrangement(id:string,sceneId?:string,pointerDrag=false):boolean{
    const view=this.preferences.view,snapshot=this.snapshot;
    if(!view||!snapshot||view.dragLocked||this.preferences.pendingCount||this.context||this.settingsOpen||this.sceneDrag.active)return false;
    if(!this.arrangement){
      const visible=this.filteredDevices().map(d=>d.did);if(!sceneId&&!visible.includes(id))return false;
      // 落盘用的完整清单必须和网格里的卡片同源：全屋视图会并进别人共享来的设备，
      // 少了它们 mergeVisibleOrder 会判「列表已变化」并整次丢掉，表现就是拖完又弹回去。
      const orderRoom=this.arrangementRoom();
      const all=localDevices(this.arrangementInventory(),snapshot.order,this.currentHome()?.rooms??[],orderRoom,view,true).map(d=>d.did);
      const sceneOriginal=this.visibleSceneTasks().map(s=>s.id);
      const sizes=Object.fromEntries(all.map(did=>[did,cardSizeForRoom(view,orderRoom,did)]));
      this.arrangement={sizes,homeId:snapshot.homeId,generation:snapshot.generation,roomId:this.roomId,orderRoom,original:visible,order:[...visible],all,selected:new Set(),sceneOriginal,sceneOrder:[...sceneOriginal],sceneHidden:[...(view.sceneShortcuts?.[this.roomId]?.hiddenSceneIds??[])],sceneSelected:new Set()};
    }
    if(sceneId){if(!this.arrangement.sceneOrder.includes(sceneId))return false;this.arrangement.sceneSelected.add(sceneId);}
    else{if(!this.arrangement.order.includes(id))return false;this.arrangement.selected.add(id);}
    this.homeMenuOpen=false;this.accountMenuOpen=false;this.deviceMenu=undefined;this.updateArrangementChrome(pointerDrag);return true;
  }
  /** 排序保存到哪一份房间清单：「共享设备」页只是全屋清单的一个切片。 */
  private arrangementRoom():string{return this.roomId==='@shared'?'*':this.roomId;}
  /** 网格实际用到的设备：全屋/共享页会把别人共享来的设备并进来。 */
  private arrangementInventory():Device[]{
    if(this.roomId!=='*'&&this.roomId!=='@shared')return this.snapshot?.devices??[];
    return [...(this.snapshot?.devices??[]),...[...this.sharedMap().values()].map(entry=>entry.device)];
  }
  private beginSceneArrangement(id:string):boolean{return !this.drag.active&&this.visibleSceneTasks().some(s=>s.id===id)&&this.beginArrangement('',id);}
  private sceneShortcutLayout():SceneShortcutLayout{return this.arrangement?{sceneIds:this.arrangement.sceneOrder,hiddenSceneIds:this.arrangement.sceneHidden}:this.preferences.view?.sceneShortcuts?.[this.roomId]??{sceneIds:[],hiddenSceneIds:[]};}
  private visibleSceneTasks(){return visibleSceneShortcuts(this.scenes.scenes,this.roomId,this.sceneShortcutLayout());}
  private saveSceneShortcutLayout(layout:SceneShortcutLayout):void{
    if(this.arrangement){this.arrangement.sceneOrder=visibleSceneShortcuts(this.scenes.scenes,this.roomId,layout).map(s=>s.id);this.arrangement.sceneHidden=layout.hiddenSceneIds;this.arrangement.sceneSelected.clear();this.refreshSceneShortcuts();this.updateArrangementChrome();}
    else this.changePreferences({operation:'setSceneShortcuts',roomId:this.roomId,...layout});
  }
  private renderSceneShortcuts():HTMLElement{
    const state=this.arrangement,locked=this.preferences.view?.dragLocked!==false;
    return sceneShortcuts(this.scenes,this.roomId,{layout:this.sceneShortcutLayout(),order:state?.sceneOrder,arranging:!!state,selected:state?.sceneSelected,
      activate:scene=>{if(this.arrangement){const selected=this.arrangement.sceneSelected;selected.has(scene.id)?selected.delete(scene.id):selected.add(scene.id);this.updateArrangementChrome();}else void this.scenes.run(scene);},
      bind:(card,scene)=>{this.sceneDrag.bind(card,scene.id,locked);card.addEventListener('contextmenu',event=>{event.preventDefault();this.openSceneMenu(scene.id,event.clientX,event.clientY);});card.addEventListener('keydown',event=>{if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'){event.preventDefault();const r=card.getBoundingClientRect();this.openSceneMenu(scene.id,r.x+r.width/2,r.y+r.height/2);}else if(!locked&&event.altKey&&['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();const ids=this.arrangement?.sceneOrder??this.visibleSceneTasks().map(s=>s.id),index=ids.indexOf(scene.id),target=ids[index+(event.key==='ArrowLeft'?-1:1)];if(target)this.sceneDrag.moveByKeyboard(card,target);}});},
      add:state?()=>this.openScenePicker():undefined
    });
  }
  private refreshSceneShortcuts():void{const host=this.root.querySelector('.home-screen .scene-shortcuts');if(host&&!this.sceneDrag.active)host.replaceWith(this.renderSceneShortcuts());}
  private openSceneMenu(id:string,x:number,y:number):void{
    if(this.arrangement||!this.visibleSceneTasks().some(s=>s.id===id))return;this.drag.cancel();this.sceneDrag.cancel();this.closeDeviceMenu();this.accountMenuOpen=false;this.homeMenuOpen=false;
    this.root.querySelector('.account-menu')?.remove();this.root.querySelector('.home-menu')?.remove();
    this.deviceMenu={kind:'scene',did:id,x:Math.max(8,Math.min(x,innerWidth-188)),y:Math.max(8,Math.min(y,innerHeight-65))};this.root.append(this.renderDeviceMenu());this.root.querySelector<HTMLButtonElement>('.device-context-menu button:not(:disabled)')?.focus({preventScroll:true});
  }
  private openScenePicker():void{
    const snapshot=this.snapshot;if(!snapshot||this.scenePicker?.open||!this.sceneDrag.settleLanding()||!this.drag.settleLanding())return;
    const roomId=this.roomId,epoch=this.homeEpoch,visible=this.visibleSceneTasks().map(s=>s.id),ids=new Set(visible);
    const picker=sceneShortcutPicker(this.scenes.scenes.filter(s=>!ids.has(s.id)),orderedRooms(this.currentHome()?.rooms??[],this.snapshot?.order),added=>{if(epoch!==this.homeEpoch||this.snapshot?.homeId!==snapshot.homeId||this.snapshot.generation!==snapshot.generation||roomId!==this.roomId)return;this.saveSceneShortcutLayout(addSceneShortcuts(this.sceneShortcutLayout(),this.visibleSceneTasks().map(s=>s.id),added));},()=>{if(this.scenePicker===picker)this.scenePicker=undefined;if(this.deferredRender&&!this.arrangement){this.deferredRender=false;this.render();}});
    updateSceneShortcutPicker(picker,this.scenes.scenes.filter(s=>!ids.has(s.id)),orderedRooms(this.currentHome()?.rooms??[],this.snapshot?.order),this.scenes.loading);
    this.scenePicker=picker;this.root.append(picker);picker.showModal();
  }
  private deferArrangeShortcuts=false;
  private updateArrangementChrome(pointerDrag=false):void{
    this.updateCardPresentationViews();
    const state=this.arrangement;if(!state)return;
    document.body.classList.add('home-is-arranging');
    const home=this.root.querySelector('.home-screen');home?.classList.add('is-arranging');
    for(const button of this.root.querySelectorAll<HTMLButtonElement>('.home-topbar button,.room-tabs button'))button.disabled=true;
    for(const card of this.root.querySelectorAll<HTMLElement>('.device-grid > .device-card')){
      const selected=state.selected.has(card.dataset.deviceId??'');card.classList.toggle('arrange-selected',selected);card.setAttribute('aria-pressed',String(selected));
      card.setAttribute('aria-label',`${card.querySelector('.device-name-text')?.textContent||card.querySelector('h3')?.textContent||'设备'}${card.dataset.shared==='true'?'（共享）':''}，${selected?'已选中':'未选中'}`);
    }
    const shortcuts=this.root.querySelector<HTMLElement>('.scene-shortcuts');
    // Keep the held task mounted: replacing its section would lose pointer capture.
    this.deferArrangeShortcuts=!!shortcuts&&(pointerDrag||this.drag.active)&&!shortcuts.querySelector('.scene-add');
    if(shortcuts&&!this.deferArrangeShortcuts){
      if(!shortcuts.querySelector('.scene-add')){const add=this.renderSceneShortcuts().querySelector('.scene-add');if(add)shortcuts.append(add);}
      shortcuts.hidden=false;shortcuts.classList.add('scene-shortcuts-arranging');sizeSceneShortcuts(shortcuts);
      for(const card of shortcuts.querySelectorAll<HTMLElement>('.scene-task')){const selected=state.sceneSelected.has(card.dataset.sceneId!);card.classList.toggle('arrange-selected',selected);const button=card.querySelector<HTMLButtonElement>('.scene-task-open');if(button){button.disabled=false;button.setAttribute('aria-pressed',String(selected));}}
    }
    let toolbar=this.root.querySelector<HTMLElement>('.home-arrange-toolbar');
    if(!toolbar){
      const cancel=button('','arrange-toolbar-button',()=>this.finishArrangement(false));cancel.append(officialIcon('home:arrange-cancel'));cancel.setAttribute('aria-label','取消排列');
      const done=button('','arrange-toolbar-button',()=>this.finishArrangement(true));done.append(officialIcon('home:arrange-done'));done.setAttribute('aria-label','完成排列');
      const count=element('span','arrange-selection-count');count.setAttribute('aria-live','polite');
      toolbar=element('div','home-arrange-toolbar',cancel,count,done);toolbar.setAttribute('role','toolbar');toolbar.setAttribute('aria-label','设备排列');this.root.append(toolbar);
    }
    toolbar.querySelector('.arrange-selection-count')!.textContent=`已选择${state.selected.size+state.sceneSelected.size}`;
  }
  private finishArrangement(save:boolean):void{
    const state=this.arrangement;if(!state)return;
    const current=this.snapshot?.homeId===state.homeId&&this.snapshot.generation===state.generation&&this.roomId===state.roomId;
    const room=state.orderRoom;
    const ids=save&&current?mergeVisibleOrder(state.all,state.original,state.order):undefined;
    const sceneChanged=JSON.stringify({sceneIds:state.sceneOrder,hiddenSceneIds:state.sceneHidden})!==JSON.stringify({sceneIds:state.sceneOriginal,hiddenSceneIds:this.preferences.view?.sceneShortcuts?.[state.roomId]?.hiddenSceneIds??[]});
    
    this.arrangement=undefined;document.body.classList.remove('home-is-arranging');this.drag.cancel();this.sceneDrag.cancel();this.root.querySelector('.home-arrange-toolbar')?.remove();
    const view=this.preferences.view;
    const sizes=Object.fromEntries(Object.entries(state.sizes).filter(([id,size])=>size!==cardSizeForRoom(view,room,id)));
    const moved=state.order.some((id,index)=>id!==state.original[index]);
    // 拖了却没能生成可保存的清单时给出提示，别再默默弹回原顺序。
    if(save&&current&&!ids&&moved){this.uiNotice={tone:'error',title:'这次排序没能保存，请返回后重新排序。'};this.render();return;}
    if(ids&&(Object.keys(sizes).length||moved||sceneChanged))this.changePreferences({operation:'setCardLayout',roomId:room,deviceIds:ids,cardSizes:sizes,...(sceneChanged?{scenes:{sceneIds:state.sceneOrder,hiddenSceneIds:state.sceneHidden}}:{})});
    this.render();
  }
  private openDeviceMenu(did:string,x:number,y:number):void{
    if(!this.drag.settleLanding()||!this.sceneDrag.settleLanding())return;
    if(!this.preferences.view||!this.filteredDevices().some(d=>d.did===did))return;
    this.drag.cancel();this.closeDeviceMenu();this.accountMenuOpen=false;this.homeMenuOpen=false;
    this.root.querySelector('.account-menu')?.remove();this.root.querySelector('.home-menu')?.remove();
    for(const toggle of this.root.querySelectorAll('.home-account,.home-title'))toggle.setAttribute('aria-expanded','false');
    this.deviceMenu={did,x:Math.max(8,Math.min(x,innerWidth-188)),y:Math.max(8,y)};
    this.root.append(this.renderDeviceMenu());
    const menu=this.root.querySelector<HTMLElement>('.device-context-menu')!;menu.style.top=`${Math.max(8,Math.min(y,innerHeight-menu.getBoundingClientRect().height-8))}px`;
    this.root.querySelector<HTMLButtonElement>('.device-context-menu button:not(:disabled):not([hidden])')?.focus({preventScroll:true});
    const current=this.deviceMenu,snapshot=this.snapshot;
    if(snapshot&&this.visibleCardSize(did)!=='large'){
      void this.transport.homeCardLargeAvailable(snapshot.homeId,snapshot.generation,did).then(available=>{
        if(this.deviceMenu!==current||this.snapshot?.homeId!==snapshot.homeId||this.snapshot?.generation!==snapshot.generation)return;
        current.large=available;
        const active=this.root.querySelector<HTMLElement>('.device-context-menu');if(!active)return;
        showLargeCardChoice(active,available);active.style.top=`${Math.max(8,Math.min(y,innerHeight-active.getBoundingClientRect().height-8))}px`;
      }).catch(()=>{});
    }
  }
  private closeDeviceMenu():void{
    this.deviceMenu=undefined;this.root.querySelector('.device-context-menu')?.remove();
  }
  private renderDeviceMenu():HTMLElement{
    const current=this.deviceMenu!,menu=element('div','device-context-menu');menu.setAttribute('role','menu');menu.setAttribute('aria-label','设备选项');
    menu.style.left=`${current.x}px`;menu.style.top=`${current.y}px`;cardMenuKeys(menu,()=>this.closeDeviceMenu());
    if(current.kind==='scene'){menu.setAttribute('aria-label','自动化选项');const hide=button('隐藏','account-menu-item',()=>{const layout=removeSceneShortcuts(this.sceneShortcutLayout(),[current.did]);this.closeDeviceMenu();this.saveSceneShortcutLayout(layout);});hide.setAttribute('role','menuitem');menu.append(hide);return menu;}
    const roomId=this.roomId,selected=this.visibleCardSize(current.did);
    menu.append(cardSizeMenu(selected,size=>{
      this.closeDeviceMenu();if(this.roomId!==roomId||size===selected)return;
      this.changePreferences({operation:'setCardSize',roomId,did:current.did,size});
    },undefined,current.large));
    if(this.arrangement)return menu;
    const homeHidden=this.preferences.view?.homeHiddenDeviceIds?.includes(current.did)??false;
    const home=button(homeHidden?'在全屋中显示':'仅在全屋隐藏','account-menu-item',()=>this.changePreferences({operation:'setHomeHidden',did:current.did,hidden:!homeHidden}));home.setAttribute('role','menuitem');
    const hide=button('隐藏设备','account-menu-item',()=>this.changePreferences({operation:'setHidden',did:current.did,hidden:true}));hide.setAttribute('role','menuitem');menu.append(home,hide);
    if(this.widgetSupport.supported){
      const pinned=this.widgetSupport.pins.find(p=>(p.kind??'device')==='device'&&p.homeId===this.snapshot?.homeId&&p.did===current.did);
      const pin=button(pinned?'取消固定到桌面':'固定到桌面','account-menu-item',()=>{
        const snapshot=this.snapshot;this.closeDeviceMenu();if(!snapshot)return;
        void (pinned?desktopWidgets.unpin(pinned.id):desktopWidgets.pin({homeId:snapshot.homeId,generation:snapshot.generation,did:current.did})).then(()=>this.refreshWidgetSupport()).catch(error=>{this.homeError=normalizeError(error);this.render();});
      });pin.setAttribute('role','menuitem');pin.disabled=!pinned&&this.widgetSupport.enabledDisplays===0;menu.append(pin);
      const device=this.snapshot?.devices.find(d=>d.did===current.did);
      if(device&&monitorEligible(device)){
        const monitorPinned=this.widgetSupport.pins.find(p=>p.kind==='monitor'&&p.homeId===this.snapshot?.homeId&&p.did===device.did);
        const monitor=button(monitorPinned?'取消监控画面卡片':'固定为监控画面卡片','account-menu-item widget-monitor-pin-item',()=>{
          const snapshot=this.snapshot;this.closeDeviceMenu();if(!snapshot)return;
          void (monitorPinned?desktopWidgets.unpin(monitorPinned.id):desktopWidgets.pinMonitor(snapshot.homeId,snapshot.generation,device.did)).then(()=>this.refreshWidgetSupport()).catch(error=>{this.homeError=normalizeError(error);this.render();});
        });monitor.setAttribute('role','menuitem');monitor.disabled=!monitorPinned&&this.widgetSupport.enabledDisplays===0;menu.append(monitor);
      }
    }return menu;
  }
  /** 共享家庭里的设备；已经出现在当前家庭设备列表里的（同一 did）不重复显示。 */
  private sharedDeviceEntries(): SharedDeviceEntry[] {
    return [...this.sharedMap().values()];
  }
  /**
   * 共享设备 did → 所属家庭。卡片网格、开关、打开面板都要用它找回家庭上下文，
   * 每次渲染都重算一遍太浪费，按「目录数据 + 当前家庭」缓存。
   */
  private sharedMap():Map<string,SharedDeviceEntry>{
    // households 在部分离线/模拟环境里还没建好，这里按空目录处理，别让整张卡片网格崩掉。
    const data=this.households?.data,homeId=this.snapshot?.homeId;
    if(this.sharedCache&&this.sharedCache.data===data&&this.sharedCache.homeId===homeId)return this.sharedCache.map;
    const local=new Set((this.snapshot?.devices??[]).map(device=>device.did));
    const map=new Map<string,SharedDeviceEntry>();
    for(const entry of sharedMembers(data??[]))if(!local.has(entry.device.did))map.set(entry.device.did,entry);
    this.sharedCache={data,homeId,map};
    return map;
  }
  private sharedEntry(did:string):SharedDeviceEntry|undefined{return this.sharedMap().get(did);}

  /** 共享设备的开关读数：一分钟一次即可，目录重拉后立刻补一次。 */
  private loadSharedSwitches(force=false):Promise<void>{
    if(!this.session?.loggedIn)return Promise.resolve();
    if(this.sharedSwitchFlight&&!force)return this.sharedSwitchFlight;
    if(!force&&Date.now()-this.sharedSwitchAt<60_000)return Promise.resolve();
    const flight=api.sharedSwitches()
      .then(rows=>{
        this.sharedSwitchAt=Date.now();
        const states:Record<string,{on:boolean|null;siid:number;piid:number;pending?:boolean}>={};
        for(const row of rows)states[row.did]={on:row.on,siid:row.siid,piid:row.piid,pending:this.sharedSwitches[row.did]?.pending};
        this.sharedSwitches=states;
        this.render();
      })
      .catch(()=>{})
      .finally(()=>{if(this.sharedSwitchFlight===flight)this.sharedSwitchFlight=undefined;});
    this.sharedSwitchFlight=flight;
    return flight;
  }

  /** 看板里直接开关共享设备：走它自己家庭的上下文，后端按 did 校验后写入。 */
  private async setSharedSwitch(entry:SharedDeviceEntry,on:boolean):Promise<void>{
    const did=entry.device.did;
    const state=this.sharedSwitches[did];
    const snapshot=this.snapshot;
    if(!snapshot||!state||state.on===on)return;
    this.sharedSwitches={...this.sharedSwitches,[did]:{...state,on,pending:true}};
    this.render();
    try{
      await api.setProperty({homeId:entry.home.id,generation:snapshot.generation,did},state.siid,state.piid,on);
    }catch(error){
      const failure=normalizeError(error);
      this.uiNotice={tone:'error',title:failure.message};
    }
    this.sharedSwitches={...this.sharedSwitches,[did]:{...state,on,pending:false}};
    void this.loadSharedSwitches(true);
    this.render();
  }

  private filteredDevices(): Device[] {
    const preferences=this.preferences.view;
    if(!preferences)return [];
    // 「共享设备」页只看别人共享来的设备。共享设备的 roomId 属于施主家庭，
    // 不能拿 '@shared' 当房间 id 过滤（会全部落空），所以按全屋 '*' 投影，
    // 再从结果里只保留共享设备本身。
    if(this.roomId==='@shared'){
      const sharedEntries=[...this.sharedMap().values()].map(entry=>entry.device);
      return localDevices(sharedEntries,undefined,[],'*',preferences,false,[])
        .filter(device=>deviceVisible(device,this.homeStatusFilter));
    }
    // 共享设备并进同一套卡片网格，和自家设备一样显示、一样能开关。
    // 房间筛选按「全屋」才并入：别人的房间 id 对当前家庭没有意义，
    // 混进具体房间视图只会多出一堆对不上号的卡片。
    const shared=this.roomId==='*'?[...this.sharedMap().values()].map(entry=>entry.device):[];
    const inventory=[...(this.snapshot?.devices??[]),...shared];
    const devices=localDevices(inventory,this.snapshot?.order,this.currentHome()?.rooms??[],this.roomId,preferences,false,this.homeCards?.cards);
    // 「在线设备」清单的勾选同时作用于这里：21 台在线 / 10 台离线就是首页图标卡片的范围。
    const status=this.homeStatusFilter;
    const shown=devices.filter(device=>deviceVisible(device,status));
    // Cameras collapse into one monitor tile; the wall stays the only camera view.
    return this.monitorCardActive()?shown.filter(device=>!monitorEligible(device)):shown;
  }
  /** Every eligible camera of this household, independent of the selected room. */
  private monitorDevices():Device[]{
    const preferences=this.preferences.view;
    if(!preferences||!this.session?.loggedIn)return [];
    const devices=localDevices(this.snapshot?.devices??[],this.snapshot?.order,this.currentHome()?.rooms??[],'*',preferences,false,this.homeCards?.cards).filter(monitorEligible);
    // 共享家庭里的摄像头同样会出现在九宫格窗口和看板统计里，三处必须同一份名单，
    // 否则首页入口卡会少算一台（看板 6 台、卡片 5 台这种对不上的情况）。
    for(const entry of this.sharedDeviceEntries()){
      if(monitorEligible(entry.device)&&!devices.some(device=>device.did===entry.device.did))devices.push(entry.device);
    }
    return devices;
  }
  /** 看家助手气泡通知：只有支持看家助手的摄像头才会报事件。 */
  private cameraAlertTargets():CameraAlertTarget[]{
   const snapshot=this.snapshot;
   if(!snapshot||!this.session?.loggedIn)return [];
   const targets:CameraAlertTarget[]=[];
   for(const device of snapshot.devices){
    if(!cameraCareSupported(device.model))continue;
    targets.push({did:device.did,name:device.name||device.model,context:{homeId:snapshot.homeId,generation:snapshot.generation,did:device.did}});
   }
   // 共享家庭里的摄像头用它自己家庭的上下文，和打开它的面板时保持一致。
   for(const entry of this.sharedDeviceEntries()){
    if(!cameraCareSupported(entry.device.model)||targets.some(target=>target.did===entry.device.did))continue;
    targets.push({did:entry.device.did,name:entry.device.name||entry.device.model,context:{homeId:entry.home.id,generation:snapshot.generation,did:entry.device.did}});
   }
   return targets;
  }
  /** 开关和「已经报过的事件」按 账号 + 家庭 分开存，换家庭不会串。 */
  private loadCameraAlertScope():void{
   const scope=cameraAlertsKey(this.session?.userId,this.snapshot?.homeId)??'';
   if(scope===this.cameraAlertScope)return;
   this.cameraAlertScope=scope;
   this.cameraAlertSwitches=readCameraAlertSwitches(scope||undefined);
   // 只推送本次打开软件之后产生的告警：换账号/家庭时丢掉上次会话记住的事件，
   // 新家庭的首轮轮询会把当时已有的事件记为基线，不会把历史告警弹出来。
   this.cameraAlertSeen={};
   writeCameraAlertSeen(cameraAlertSeenKey(this.session?.userId,this.snapshot?.homeId),{});
  }
  private persistCameraAlertSwitch(did:string,on:boolean):void{
   this.loadCameraAlertScope();
   this.cameraAlertSwitches={...this.cameraAlertSwitches,[did]:on};
   writeCameraAlertSwitches(cameraAlertsKey(this.session?.userId,this.snapshot?.homeId),this.cameraAlertSwitches);
   this.syncCameraAlertWatcher();
  }
  /** 切换气泡停留时长（7/25 秒）：全局偏好，存本地并重画看板让开关状态同步。 */
  private setCameraAlertDuration(duration:CameraAlertDuration):void{
   this.cameraAlertDuration=duration;
   writeCameraAlertDuration(duration);
   this.syncCameraAlertWatcher();
   this.render();
  }
  /** 把当前家庭的看家摄像头（带各自的通知开关）和气泡停留时长同步给 Rust 后台轮询。 */
  private syncCameraAlertWatcher():void{
   if(!isTauri())return;
   const snapshot=this.snapshot;
   if(!snapshot||!this.session?.loggedIn){void clearCameraAlertWatcher();return;}
   const scope=cameraAlertsKey(this.session.userId,snapshot.homeId)??'';
   // 看家摄像头交给后台轮询，每台带自己的通知开关：没开通知的既不进消息中心（铃铛未读），也不弹气泡。
   const targets=this.cameraAlertTargets()
    .map(target=>({did:target.did,name:target.name,homeId:target.context.homeId,generation:target.context.generation,
      notify:cameraAlertSwitchOn(this.cameraAlertSwitches,target.did)}));
   void configureCameraAlertWatcher(scope,this.cameraAlertDuration,targets);
  }
  /** 登录并选中家庭后开始盯看家助手事件；退出登录就停。 */
  private startCameraAlerts():void{
   this.loadCameraAlertScope();
   if(isTauri()){
    // 主窗口隐藏后 WebView 会被内存策略挂起，轮询必须放在 Rust 后台；
    // 这样通知照常弹，点通知时 Rust 会先恢复主窗口再投递点击事件。
    this.cameraAlerts.stop();
    this.syncCameraAlertWatcher();
   }else{
    this.cameraAlerts.start();
   }
   if(!this.cameraAlertClicks){
    // 点击监听要一直挂着：系统只在气泡还挂在屏幕上的那几秒里回报点击。
    this.cameraAlertClicks=listenCameraAlertClicks((did,date,eventId)=>{void this.openCameraAlarm(did,date,eventId);}).catch(()=>undefined);
   }
   if(!this.cameraInboxClickBound){
    // 标题栏消息面板里点某条报警：和点系统气泡走同一条跳转，直接播放那段录像。
    this.cameraInboxClickBound=true;
    window.addEventListener('camera-alert-open',event=>{
     const {did,date,eventId}=(event as CustomEvent<{did?:string;date?:string;eventId?:string}>).detail??{};
     if(typeof did==='string'&&typeof date==='string'&&typeof eventId==='string'&&did&&date&&eventId)void this.openCameraAlarm(did,date,eventId);
    },{signal:this.lifetime.signal});
   }
  }
  private stopCameraAlerts():void{
   this.cameraAlerts.stop();
   if(isTauri())void clearCameraAlertWatcher();
  }
  /** 家电完成提醒：只看本家庭里洗衣机/电饭锅这类设备。 */
  private applianceAlertTargets():ApplianceAlertTarget[]{
   const snapshot=this.snapshot;
   if(!snapshot||!this.session?.loggedIn)return [];
   return snapshot.devices.filter(device=>applianceAlertSupported(device)).map(device=>({did:device.did,name:device.name||device.model,device}));
  }
  private loadApplianceAlertScope():void{
   const scope=applianceAlertsKey(this.session?.userId,this.snapshot?.homeId)??'';
   if(scope===this.applianceAlertScope)return;
   this.applianceAlertScope=scope;
   this.applianceAlertSwitches=readApplianceAlertSwitches(scope||undefined);
   this.applianceAlerts.reset();
  }
  private persistApplianceAlertSwitch(did:string,on:boolean):void{
   this.loadApplianceAlertScope();
   this.applianceAlertSwitches={...this.applianceAlertSwitches,[did]:on};
   writeApplianceAlertSwitches(applianceAlertsKey(this.session?.userId,this.snapshot?.homeId),this.applianceAlertSwitches);
  }
  private startApplianceAlerts():void{
   this.loadApplianceAlertScope();
   this.applianceAlerts.start();
   if(!this.applianceAlertClicks){
    this.applianceAlertClicks=listenApplianceAlertClicks(did=>{void this.openApplianceAlert(did);}).catch(()=>undefined);
   }
  }
  private stopApplianceAlerts():void{
   this.applianceAlerts.stop();
  }
  /** 点完成气泡：直接打开这台家电的设备页。 */
  private async openApplianceAlert(did:string):Promise<void>{
   const snapshot=this.snapshot;
   if(!snapshot)return;
   const shared=this.sharedEntry(did);
   const device=shared?.device??snapshot.devices.find(item=>item.did===did);
   if(!device)return;
   await this.openPanel(device,shared?.home.id);
  }
  /** 点气泡：打开这台摄像头，并直接播放那条报警录像。 */
  private async openCameraAlarm(did:string,date:string,eventId:string):Promise<void>{
   const snapshot=this.snapshot;
   if(!snapshot)return;
   const shared=this.sharedEntry(did);
   const device=shared?.device??snapshot.devices.find(item=>item.did===did);
   if(!device)return;
   this.pendingCameraAlarm={did,date,eventId};
   await this.openPanel(device,shared?.home.id);
   this.applyPendingCameraAlarm();
  }
  /** 摄像头页面是异步加载的：等它就位后再把待播的报警录像放进去。 */
  private applyPendingCameraAlarm():void{
   const alarm=this.pendingCameraAlarm;
   if(!alarm||!this.cameraPlayer||this.context?.did!==alarm.did)return;
   this.pendingCameraAlarm=undefined;
   void this.cameraPlayer.showCareEvent(alarm.date,alarm.eventId);
  }
  /** The monitor tile leads the packing order so it always owns the first cell. */
  private gridOrder(ids:string[]):string[]{
    return this.monitorCardActive()?[MONITOR_CARD_ID,...ids]:ids;
  }
  /** 排列过程中重画网格也要守住用户刚拖出来的顺序，否则一次后台刷新就会把卡片弹回原位。 */
  private arrangementGridOrder(ids:string[]):string[]{
    const order=this.arrangement?.order;
    if(!order)return this.gridOrder(ids);
    const visible=new Set(ids),known=new Set(order);
    return this.gridOrder([...order.filter(id=>visible.has(id)),...ids.filter(id=>!known.has(id))]);
  }
  /**
   * 首页路由器卡片显示实时上下行：和路由器页共用同一个 RouterState 会话，
   * 面板打开时由面板自己驱动，这里只负责首页那一次轮询。
   */
  private syncHomeRouterRates():void{
    if(this.context||this.settingsOpen||this.roomId==='@scenes'||this.session?.loggedIn!==true){
      if(!this.context&&!this.settingsOpen)this.router.close();
      return;
    }
    const snapshot=this.snapshot;
    const device=snapshot?.devices.find(candidate=>candidate.online&&routerPageEligible(candidate,undefined));
    if(!snapshot||!device){this.router.close();return;}
    const context={homeId:snapshot.homeId,generation:snapshot.generation,did:device.did};
    this.router.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));
    // RouterState 自己每 10 秒续一次；这里只在还没有报告时起个头，避免每次
    // 渲染都再打一次网关。
    if(this.router.report?.did!==device.did)void this.router.load(context);
  }
  /** 首页时钟每秒走一格：只改那三小段文字，不碰其它节点，也不触发渲染。 */
  private startGreetingClock():void{
    if(this.greetingTimer)clearInterval(this.greetingTimer);
    const tick=()=>{
      const word=this.root.querySelector('.home-greeting-word'),hello=greetingWord();
      if(word&&word.textContent!==hello)word.textContent=hello;
      const time=this.root.querySelector('.home-greeting-time'),stamp=clockText();
      if(time&&time.textContent!==stamp)time.textContent=stamp;
      const date=this.root.querySelector('.home-greeting-date'),day=dateText();
      if(date&&date.textContent!==day)date.textContent=day;
      const lunar=this.root.querySelector('.home-greeting-lunar'),lunarStamp=lunarText();
      if(lunar&&lunar.textContent!==lunarStamp)lunar.textContent=lunarStamp;
    };
    tick();
    this.greetingTimer=setInterval(tick,1000);
    // 天气半小时刷新一次；刚进首页（还没取过）就先取一次。
    if(this.weatherTimer)clearInterval(this.weatherTimer);
    this.weatherTimer=setInterval(()=>{void this.refreshLocalWeather();},30*60*1000);
    if(this.localWeather===undefined&&Date.now()-this.weatherFetchedAt>60_000)void this.refreshLocalWeather();
  }
  /** 问候条里的天气文字：城市 + 气温 + 天气说法。 */
  private greetingWeatherText():string{
    const weather=this.localWeather;
    if(!weather)return '';
    return `${weather.city} ${weather.temperature}°C ${weather.description}`;
  }
  /** 只改问候条那一段天气文字，不整页重绘。 */
  private patchGreetingWeather():void{
    const node=this.root.querySelector<HTMLElement>('.home-greeting-weather'),sep=this.root.querySelector<HTMLElement>('.home-greeting-weather-sep');
    if(!node)return;
    const text=this.greetingWeatherText();
    if(node.textContent!==text)node.textContent=text;
    node.hidden=!text;
    if(sep)sep.hidden=!text;
  }
  /** 取一次本机所在地区的实时天气（IP 粗粒度定位），失败就隐藏这一段。 */
  private async refreshLocalWeather():Promise<void>{
    this.weatherFetchedAt=Date.now();
    try{this.localWeather=await api.localWeather();}
    catch{this.localWeather=null;}
    this.patchGreetingWeather();
  }
  private sampleDashboard():void{
    const home=this.snapshot?.homeId;
    if(!home)return;
    const metrics=collectMetrics(this.homeCards?.statuses,this.preferences.view?.climateDeviceId);
    if(Object.values(metrics).every(value=>value===undefined))return;
    this.dashboardPoints=appendPoint(home,{at:Date.now(),...metrics});
    this.dashboardSampledAt=Date.now();
    this.patchDashboard();
  }
  /** 只替换看板这一块，不整页重绘：首页卡片、滚动位置、输入框都不动。
   *  返回 false 表示看板还没挂到页面上，调用方可以补一次整页重绘。 */
  private patchDashboard():boolean{
    if(this.drag.active||this.sceneDrag.active||this.arrangement)return false;
    const current=this.root.querySelector('.dashboard');
    if(!current)return false;
    const next=this.dashboardView();
    if(!next)return false;
    current.replaceWith(next);
    return true;
  }
  /** 卡片读数随时在变，30 秒采一次保证切回首页看到的就是当前值；
   *  同桶内读数不变时 appendPoint 直接返回，不会反复写 localStorage。 */
  private startDashboardSampling():void{
    if(this.dashboardTimer)clearInterval(this.dashboardTimer);
    if(this.dashboardHistoryTimer)clearInterval(this.dashboardHistoryTimer);
    this.sampleDashboard();
    this.dashboardTimer=setInterval(()=>this.sampleDashboard(),15_000);
    // 用电量是云端按天汇总的，隔 5 分钟重新取一次：自动接入的温湿度计也在这个周期里刷新。
    this.dashboardHistoryTimer=setInterval(()=>{void this.loadDashboardHistory(true);},2*60*1000);
    // 进首页就自己拉一次，不让用户先点「立即刷新」才看到用电/用水图表。
    void this.loadDashboardHistory(true);
    // 电网用电按天出数：先读本地缓存立刻显示，每 6 小时联网刷新一次。
    // 国网登录令牌寿命很短，刷新一次就要重登一次；刷新太勤会撞上每日登录次数上限（RK001）。
    if(this.gridTimer)clearInterval(this.gridTimer);
    this.gridTimer=setInterval(()=>{void this.loadGridState(true);},6*60*60*1000);
    void this.loadGridState(false);
  }
  /** 电网账号：先读本地缓存的账号与逐日用电，需要时再联网刷新；失败保留旧数据。 */
  private async loadGridState(refresh=false):Promise<void>{
    if(this.gridLoading)return;
    this.gridLoading=true;
    try{
      if(this.gridSelectedId===undefined){
        try{this.gridSelectedId=localStorage.getItem('mijia.desktop.grid.v1')??undefined;}catch{/* 存不下就每次默认第一个户号 */}
      }
      const state=refresh?await api.utilityRefresh():await api.utilityState();
      this.gridState=state;
      this.gridSelectedId=pickAccount(state.accounts??[],this.gridSelectedId)?.id;
      if(!this.patchDashboard()&&!this.disposed&&!this.drag.active&&!this.sceneDrag.active&&!this.arrangement)this.render();
    }catch{
      // 浏览器预览等没有本地命令的环境：显示空态卡片，别一直停在「读取中」。
      if(!this.gridState){this.gridState={accounts:[]};this.patchDashboard();}
    }finally{
      this.gridLoading=false;
    }
  }
  /** 本地采样只能攒「从今往后」的点，所以进首页时向云端补一次最近 24 小时，
   *  按 2 分钟桶并进本地存储，趋势图立刻就有曲线。`force` 用于「立即刷新」。 */
  private async loadDashboardHistory(force=false):Promise<void>{
    const snapshot=this.snapshot;
    if(!snapshot)return;
    const key=`${snapshot.homeId}:${snapshot.generation}`;
    if(!force&&this.dashboardHistoryFor===key)return;
    if(this.dashboardHistoryLoading){this.dashboardHistoryReload=true;return;}
    this.dashboardHistoryFor=key; this.dashboardHistoryReload=false;
    this.dashboardHistoryLoading=true;
    try{
      // 温湿度曲线按半小时聚合、铺满最近 3 天，所以云端也补 3 天的时序。
      const history=await api.dashboardHistory(snapshot.homeId,snapshot.generation,72);
      if(this.disposed||this.snapshot?.homeId!==snapshot.homeId||this.snapshot.generation!==snapshot.generation)return;
      this.dashboardPoints=mergeHistory(snapshot.homeId,history);
      this.dashboardClimate={device:history.climateDevice,manual:history.climateManual===true};
      this.dashboardEnergy={
        devices:history.energy??[],
        today:history.energyToday,
        month:history.energyMonth,
        power:history.energyPower,
        days:(history.energyDays??[]).map(sample=>({at:sample.at*1000,value:sample.value})),
      };
      this.dashboardWater={
        today:history.waterToday,
        month:history.waterMonth,
        devices:history.waterDevices??[],
        days:(history.water??[]).map(sample=>({at:sample.at*1000,value:sample.value})),
      };
      this.dashboardHistoryRetries=0;
      this.dashboardHistoryUnavailable=false;
      // 数据到得比看板 DOM 早（还在加载首页）时，补一次整页重绘，别让图表空着。
      if(!this.patchDashboard()&&!this.drag.active&&!this.sceneDrag.active&&!this.arrangement)this.render();
    }catch{
      // 云端拉不到历史（429/断网等）时，四张统计卡统一展示示例数据并标注「示例」。
      this.dashboardHistoryUnavailable=true;
      if(this.patchDashboard()){/* 已重绘 */}else if(!this.disposed&&!this.drag.active&&!this.sceneDrag.active&&!this.arrangement)this.render();
      // 云端没有历史（或设备不支持）时保持本地采样，下次进首页再试。
      if(this.dashboardHistoryFor===key)this.dashboardHistoryFor=undefined;
      // 启动时云端偶发超时很常见：8 秒后自动补，最多两次，不用用户手点「立即刷新」。
      if(!this.disposed&&this.dashboardHistoryRetries<2&&this.dashboardHistoryRetry===undefined){
        this.dashboardHistoryRetries+=1;
        this.dashboardHistoryRetry=setTimeout(()=>{this.dashboardHistoryRetry=undefined;void this.loadDashboardHistory(true);},8000);
      }
    }finally{
      this.dashboardHistoryLoading=false;
      if(this.dashboardHistoryReload){this.dashboardHistoryReload=false;this.dashboardHistoryFor=undefined;void this.loadDashboardHistory(true);}
    }
  }
  /** 「立即刷新」：不只刷看板，先把当前家庭全部设备和共享进来的设备一起拉新，
   *  再重新采样看板并取云端历史（温度和用电/用水统计）。
   *  顺序不能反：共享目录刷新后后端才知道最新共享设备，看板历史和共享开关才能读到它们。 */
  private refreshDashboard():void{
    void this.refreshDashboardAll();
  }
  private async refreshDashboardAll():Promise<void>{
    if(!this.snapshot)return;
    const epoch=this.homeEpoch;
    // 当前家庭设备列表（在线/离线、名称、房间）与共享家庭目录并行刷新。
    await Promise.all([this.refreshDevices(false),this.households.load(true)]);
    if(epoch!==this.homeEpoch||this.disposed)return;
    // 刷新当前家庭所有设备卡片状态，以及共享设备的开关读数。
    await Promise.all([this.loadHomeCards(),this.loadSharedSwitches(true)]);
    if(epoch!==this.homeEpoch||this.disposed)return;
    this.sampleDashboard();
    this.patchDashboard();
    await this.loadDashboardHistory(true);
    void this.loadGridState(true);
  }
  /** 设备页刚读到的功率直接回填看板的「当前功率合计」：只动增量，
   *  不用等 5 分钟的历史刷新，也不用为一次回填重拉整条曲线。 */
  private applyPanelPower(panel:DevicePanel):void{
    const value=powerReading(panel).value;
    if(value==null)return;
    this.dashboardPowerSeen=true;
    this.applyDevicePower(panel.did,value);
  }
  /** 把某台设备的最新瓦数改进合计：合计 = 旧合计 - 旧分项 + 新分项，只替换看板这一块。 */
  private applyDevicePower(did:string,value:number):boolean{
    const energy=this.dashboardEnergy;
    if(!energy)return false;
    const index=energy.devices.findIndex(entry=>entry.did===did);
    if(index<0)return false;
    const previous=energy.devices[index].power??0;
    if(Math.abs(previous-value)<0.05)return false;
    const devices=energy.devices.map((entry,at)=>at===index?{...entry,power:value}:entry);
    const base=energy.power??energy.devices.reduce((sum,entry)=>sum+(entry.power??0),0);
    this.dashboardEnergy={...energy,devices,power:Math.round((base+value-previous)*10)/10};
    this.patchDashboard();
    return true;
  }
  /**
   * 卡片上按了开关之后调用：灯和插座通电后要 1~3 秒才上报功率，
   * 光等 5 分钟一次的云端汇总，看板会一直停在旧数字上。这里隔几秒追读一次卡片状态，
   * 读到功率就立刻改进合计；设备不在用电统计里（没有计量）就直接跳过。
   */
  private watchCardPower(did:string):void{
    if(!this.dashboardEnergy?.devices.some(entry=>entry.did===did))return;
    for(const timer of this.powerWatchTimers.get(did)??[])clearTimeout(timer);
    this.powerWatchTimers.set(did,[1500,4000,9000,18000].map(delay=>setTimeout(()=>{void this.pollCardPower(did);},delay)));
  }
  private async pollCardPower(did:string):Promise<void>{
    if(this.disposed)return;
    try{await this.loadHomeCards([did]);}catch{return;}
    const watts=cardPowerWatts(this.homeCards?.statuses?.find(status=>status.did===did));
    if(watts!=null)this.applyDevicePower(did,watts);
  }
  private clearPowerWatch():void{
    for(const timers of this.powerWatchTimers.values())for(const timer of timers)clearTimeout(timer);
    this.powerWatchTimers.clear();
  }
  /** 看板分类清单（灯光/空调/插座）要用的开关状态：取首页卡片的当前开关与进行中的写入。 */
  /** 看板开关点下后先本地翻状，统计数字跟着立刻变；云端确认后再落到真实读数。 */
  private dashboardToggleOverride:Record<string,boolean>={};
  private dashboardDeviceStates():Record<string,import('./dashboard').DashboardDeviceState>{
    const states:Record<string,import('./dashboard').DashboardDeviceState>={};
    for(const device of this.snapshot?.devices??[]){
      const card=this.cardIndex.find(this.homeCards?.cards,device.did);
      if(!card)continue;
      const power=cardPowerText(this.homeCards?.statuses?.find(status=>status.did===device.did));
      states[device.did]={on:card.selected,pending:!!this.homeCardOps.get(device.did)?.pending,...(power?{power}:{}),model:device.model,
        ...(card.kind==='power'?{binding:{...card.binding}}:{})};
    }
    // 本地即时覆盖：开关点下后统计与开关状态马上反映用户的操作。
    for(const [did,on] of Object.entries(this.dashboardToggleOverride)){
      if(!states[did])states[did]={on};
      else states[did]={...states[did],on};
    }
    return states;
  }
  /**
   * 看板清单里的开关：先本地翻状并立刻重画看板（统计数字同步变化），
   * 再走最短路径写属性，不经过首页卡片那套要等云端确认的排队逻辑。
   */
  private async toggleDashboardSwitch(did:string,on:boolean,sharedByDid:Map<string,SharedDeviceEntry>):Promise<void>{
    const snapshot=this.snapshot;
    if(!snapshot)return;
    const entry=sharedByDid.get(did);
    const state=this.dashboardDeviceStates()[did];
    const binding=state?.binding??(entry?{siid:this.sharedSwitches[did]?.siid??0,piid:this.sharedSwitches[did]?.piid??0}:undefined);
    if(!binding||!binding.siid){this.uiNotice={tone:'error',title:'这台设备暂时没有可用的开关。'};this.render();return;}
    if(entry?.device.sharedReadOnly){this.uiNotice={tone:'error',title:'对方没有共享这台设备的控制权限'};this.render();return;}
    const homeId=state?.homeId??entry?.home.id??snapshot.homeId;
    // 立即本地覆盖并重画看板：用户点下开关的同一帧统计就跟上。
    this.dashboardToggleOverride={...this.dashboardToggleOverride,[did]:on};
    this.patchDashboard();
    let ok=false;
    try{
      await api.setProperty({homeId,generation:snapshot.generation,did},binding.siid,binding.piid,on);
      ok=true;
      // 成功后写回真实读数来源，清掉本地覆盖，避免下次刷新又弹回去。
      if(entry)this.sharedSwitches={...this.sharedSwitches,[did]:{...this.sharedSwitches[did],on,pending:false}};
      else{
        const card=this.cardIndex.find(this.homeCards?.cards,did);
        if(card)this.homeCards={...this.homeCards!,cards:this.homeCards!.cards.map(item=>item.did===did?{...item,selected:on}:item)};
      }
    }catch(error){
      const failure=normalizeError(error);
      this.uiNotice={tone:'error',title:failure.message};
    }
    const next={...this.dashboardToggleOverride};delete next[did];this.dashboardToggleOverride=next;
    this.patchDashboard();
    // 写入成功后立刻重新采样并拉一次云端历史，统计卡片不会停在旧读数上。
    if(ok){this.watchCardPower(did);this.refreshDashboard();}
  }
  private dashboardView():HTMLElement|undefined{
   const snapshot=this.snapshot;
   if(!snapshot||!snapshot.devices.length)return;
   this.loadCameraAlertScope();this.loadApplianceAlertScope();
    // 共享设备也进看板：统计、品类清单、监控数量都按和自己家庭一样的逻辑走。
    const shared=this.sharedDeviceEntries();
    const sharedByDid=new Map(shared.map(entry=>[entry.device.did,entry]));
    const devices=[...snapshot.devices,...shared.map(entry=>entry.device)];
    const monitors=this.monitorDevices();
    const deviceStates={...this.dashboardDeviceStates()};
    for(const [did,state] of Object.entries(this.sharedSwitches)){
      const entry=this.sharedEntry(did);
      deviceStates[did]={on:state.on,pending:!!state.pending,readOnly:!!entry?.device.sharedReadOnly,source:entry?.home.name,
        model:entry?.device.model,binding:{siid:state.siid,piid:state.piid},homeId:entry?.home.id,
        ...(this.dashboardToggleOverride[did]!==undefined?{on:this.dashboardToggleOverride[did]}:{})};
    }
    // 「监控」清单要覆盖每一台能弹气泡的摄像头（含未加入九宫格的），否则用户
    // 收到某台摄像头的报警却找不到关掉它的开关。清单以九宫格同一份 monitors 为底，
    // 再补上支持看家助手的其他摄像头：以前只拿后者当清单，「监控 5 台」点开却只有
    // 4 台，少的正是那台不支持看家助手的机型。统计台数仍按 monitors。
    const alertDevices=[...monitors];
    for(const device of devices){
      if(cameraCareSupported(device.model)&&!alertDevices.some(item=>item.did===device.did))alertDevices.push(device);
    }
    // 温湿度数据源改为在看板卡片右上角直接选：候选与设置页原先一致，只列当前家庭设备。
    const climateSelected=this.preferences.view?.climateDeviceId;
    const climateSources:import('./dashboard').ClimateSource[]=snapshot.devices.filter(climateCandidate).map(device=>({did:device.did,name:device.name,roomName:device.roomName,online:device.online}));
    if(climateSelected&&!climateSources.some(source=>source.did===climateSelected)){
      const known=snapshot.devices.find(device=>device.did===climateSelected);
      climateSources.push({did:climateSelected,name:known?.name??this.dashboardClimate?.device??'已移除的设备',roomName:known?.roomName,online:known?.online});
    }
    const selectedSource=climateSelected?climateSources.find(source=>source.did===climateSelected):undefined;
    const climateView=climateSelected?{device:selectedSource?.name??this.dashboardClimate?.device??'已移除的设备',manual:true}:this.dashboardClimate;
    return dashboardSection({points:this.dashboardPoints,devices,monitors,alertDevices,energy:this.dashboardEnergy,water:this.dashboardWater,climate:climateView,deviceStates,sharedIds:new Set(sharedByDid.keys())},{account:this.session?.userId,homeId:snapshot.homeId,grid:this.gridState,gridSelected:this.gridSelectedId,onGridSelect:id=>{this.gridSelectedId=id;try{localStorage.setItem('mijia.desktop.grid.v1',id);}catch{/* 存不下也不影响这次切换 */}this.patchDashboard();},onGridChanged:state=>{this.gridState=state;this.gridSelectedId=pickAccount(state.accounts??[],this.gridSelectedId)?.id;this.patchDashboard();},onGridRefresh:()=>this.refreshDashboard(),climateSources,climateSelected,onClimateDevice:did=>this.changePreferences({operation:'setClimateDevice',did}),historyUnavailable:this.dashboardHistoryUnavailable,onOpenDevice:did=>{const entry=sharedByDid.get(did);if(entry){void this.openPanel(entry.device,entry.home.id);return;}void this.openDesktopWidget(snapshot.homeId,did);},onToggleDevice:(did,on)=>void this.toggleDashboardSwitch(did,on,sharedByDid),statusFilter:this.homeStatusFilter,onDeviceStatusFilter:show=>{this.setDeviceStatusFilter(show);},alertSwitches:this.cameraAlertSwitches,onAlertSwitch:(did,on)=>this.cameraAlerts.setOn(did,on),alertDuration:this.cameraAlertDuration,onAlertDuration:value=>this.setCameraAlertDuration(value),applianceAlertSwitches:this.applianceAlertSwitches,onApplianceAlertSwitch:(did,on)=>this.applianceAlerts.setOn(did,on),applianceAlertDids:new Set(snapshot.devices.filter(device=>applianceAlertSupported(device)).map(device=>device.did)),
    widgetPins:{
     supported:this.widgetSupport.supported,
     enabled:(this.widgetSupport.enabledDisplays??0)>0,
     pinned:new Set<DashboardCard>(dashboardCardList.map(card=>card.id).filter((id):id is 'temperature'|'humidity'|'energy'|'water'=>id!=='grid'&&this.widgetSupport.pins.some(pin=>pin.homeId===snapshot.homeId&&pin.did===`dashboard:${id}`))),
     toggle:card=>this.toggleDashboardWidgetPin(card),
    }});
  }
  /** 首页统计卡固定/取消固定到桌面：和桌面卡片标题菜单里的切换共用同一份后端 pin 配置。 */
  private toggleDashboardWidgetPin(card:DashboardCard):void{
    const snapshot=this.snapshot;if(!snapshot||card==='grid')return;
    const did=`dashboard:${card}`,pinned=this.widgetSupport.pins.find(pin=>pin.homeId===snapshot.homeId&&pin.did===did);
    const action=pinned?desktopWidgets.unpin(pinned.id):desktopWidgets.pinData(snapshot.homeId,snapshot.generation,card);
    void action.then(()=>this.refreshWidgetSupport()).catch(error=>{this.homeError=normalizeError(error);this.render();});
  }
  /** 改在线/离线筛选：存偏好、刷新首页，并通知已经打开的九宫格窗口。 */
  private setDeviceStatusFilter(show:DeviceStatusFilter):void{
    this.homeStatusFilter={...show};
    writeDeviceStatusFilter(this.homeStatusFilter);
    this.render();
    void emit('device-status-filter-changed',this.homeStatusFilter).catch(()=>{});
  }
  private routerRateCaption(did:string):string|undefined{
    const report=this.router.report;
    const cached=report?.did===did?{down:report.downloadBps,up:report.uploadBps}:this.routerCards.get(did);
    if(!cached)return;
    const down=routerRateText(cached.down),up=routerRateText(cached.up);
    if(!down&&!up)return;
    return [down?`下载 ${down}`:'',up?`上传 ${up}`:''].filter(Boolean).join(' · ');
  }
  /** 速率每 6 秒变一次，只改副标题文字，避免整张卡片重绘闪一下。 */
  private patchRouterRates():void{
    for(const card of this.root.querySelectorAll<HTMLElement>('.home-screen .device-card')){
      const did=card.dataset.deviceId;if(!did)continue;
      const caption=this.routerRateCaption(did);if(!caption)continue;
      const room=card.querySelector<HTMLElement>('.device-room');
      if(room&&room.textContent!==caption)room.textContent=caption;
    }
  }
  /** 体重秤卡片最近一次体重：称重低频，5 分钟刷新一次，失败退避避免反复重读。 */
  private startScaleCardPolling():void{
    if(this.scaleCardTimer)clearInterval(this.scaleCardTimer);
    this.scaleCardTimer=setInterval(()=>{void this.pollScaleCards();},5*60*1000);
  }
  private async pollScaleCards():Promise<void>{
    const snapshot=this.snapshot;
    if(!snapshot||this.disposed||this.context||this.settingsOpen||this.accountOpen||this.arrangement||this.drag.active)return;
    if(document.visibilityState==='hidden')return;
    const devices=this.filteredDevices().filter(device=>device.online&&!device.sharedReadOnly&&!this.sharedEntry(device.did)&&applianceDetailCategory(device)==='scale'&&(this.scaleCardFailures.get(device.did)??0)<3);
    if(!devices.length)return;
    let changed=false;
    await Promise.all(devices.map(async device=>{
      try{
        const report=await this.transport.scaleHistory({homeId:snapshot.homeId,generation:snapshot.generation,did:device.did},{});
        const kg=report.records[0]?.weight??report.latestWeight;
        if(kg!==undefined&&Number.isFinite(kg)&&kg>0){
          const previous=this.scaleCardWeights.get(device.did);
          if(!previous||previous.kg!==kg){this.scaleCardWeights.set(device.did,{at:Date.now(),kg});changed=true;}
        }
        this.scaleCardFailures.delete(device.did);
      }catch{
        this.scaleCardFailures.set(device.did,(this.scaleCardFailures.get(device.did)??0)+1);
      }
    }));
    if(changed)this.patchScaleCards();
  }
  private scaleCardCaption(device:Device):string|undefined{
    const cached=this.scaleCardWeights.get(device.did);
    if(!cached)return;
    const room=device.roomName||this.currentHome()?.rooms.find(entry=>entry.id===device.roomId)?.name||'未分配房间';
    return `${room} | ${cached.kg.toFixed(1)}kg`;
  }
  private patchScaleCards():void{
    const devices=this.filteredDevices();
    for(const card of this.root.querySelectorAll<HTMLElement>('.home-screen .device-card[data-device-id]')){
      const did=card.dataset.deviceId,device=did?devices.find(entry=>entry.did===did):undefined;
      if(!device||applianceDetailCategory(device)!=='scale')continue;
      const caption=this.deviceCardCaption(device),target=card.querySelector<HTMLElement>('.device-room');
      if(target&&target.textContent!==caption)target.textContent=caption;
    }
  }
  private startRouterCardPolling():void{
    if(this.routerCardTimer)clearInterval(this.routerCardTimer);
    this.routerCardTimer=setInterval(()=>{void this.pollRouterCards();},6000);
  }
  /** 每轮把该家庭所有在线路由器都拉一遍；单台失败只累计它自己的失败次数，
   *  连续失败 3 次后暂停 5 分钟再试，不会因为早期一次失败就永久没有网速。 */
  private async pollRouterCards():Promise<void>{
    const snapshot=this.snapshot;
    if(!snapshot||this.disposed||this.context||this.settingsOpen||this.accountOpen||this.arrangement||this.drag.active)return;
    if(document.visibilityState==='hidden')return;
    const now=Date.now();
    const devices=this.filteredDevices().filter(entry=>entry.online&&!entry.sharedReadOnly&&!this.sharedEntry(entry.did)&&routerPageEligible(entry)&&
      ((this.routerFailures.get(entry.did)??0)<3||now>(this.routerRetryAt.get(entry.did)??0)));
    for(const device of devices){
      if(this.disposed)return;
      try{
        const rates=await this.transport.routerRates({homeId:snapshot.homeId,generation:snapshot.generation,did:device.did});
        this.routerFailures.delete(device.did);this.routerRetryAt.delete(device.did);
        const previous=this.routerCards.get(device.did);
        if(!previous||previous.down!==rates.downloadBps||previous.up!==rates.uploadBps){
          this.routerCards.set(device.did,{at:Date.now(),down:rates.downloadBps,up:rates.uploadBps});
          this.patchRouterRates();
        }else this.patchRouterRates();
      }catch{
        const failures=(this.routerFailures.get(device.did)??0)+1;
        this.routerFailures.set(device.did,failures);
        if(failures>=3)this.routerRetryAt.set(device.did,Date.now()+5*60*1000);
      }
    }
  }
  private monitorCardActive():boolean{
    // 共享设备页只显示别人共享来的设备卡；本家庭的监控九宫格入口卡不放进来，
    // 否则会在共享列表里多出一张样式/来源都不同的卡片。
    if(this.roomId==='@shared')return false;
    return !this.arrangement&&!this.drag.active&&this.monitorDevices().length>0;
  }
  private renderMonitorCard():HTMLElement{
    const devices=this.monitorDevices();
    this.monitorCardSignature=devices.map(device=>`${device.did}:${device.online?1:0}`).join(',');
    // Same footprint as any other device card: the wall is an entry point, not a
    // banner. A large tile would eat two columns the moment it is added.
    return monitorCardView({devices,size:'medium',running:this.monitorRunning,open:()=>{
      if(this.arrangement||this.drag.active||this.monitorOpening)return;
      void this.beginMonitor();
    }});
  }
  private sceneDevices():Device[]{
    const preferences=this.preferences.view;
    return preferences?localDevices(this.snapshot?.devices??[],this.snapshot?.order,this.currentHome()?.rooms??[],'*',{...preferences,splitSwitches:true},false,this.homeCards?.cards):[];
  }
  private renderHomeScenes():HTMLElement{
    const devices=this.sceneDevices(),cards=devices.map(d=>this.displayedHomeCard(d)).filter((c):c is HomeCardEntry=>!!c);
    return this.scenesView.render({devices,rooms:orderedRooms(this.currentHome()?.rooms??[],this.snapshot?.order),cards,state:this.scenes});
  }
  private updateHomeScenes():void{
    if(!this.snapshot||this.settingsOpen||this.homeContentLoading)return;
    if(this.scenePicker?.open){const visible=new Set(this.visibleSceneTasks().map(scene=>scene.id));updateSceneShortcutPicker(this.scenePicker,this.scenes.scenes.filter(scene=>!visible.has(scene.id)),orderedRooms(this.currentHome()?.rooms??[],this.snapshot.order),this.scenes.loading);}
    if(this.arrangement){
      if(!this.sceneDrag.active){this.arrangement.sceneOrder=this.visibleSceneTasks().map(scene=>scene.id);this.refreshSceneShortcuts();}
      this.updateArrangementChrome();return;
    }
    if(this.sceneDrag.active||this.scenePicker?.open)return;
    const active=document.activeElement instanceof HTMLElement?document.activeElement.closest<HTMLElement>('[data-focus-key]')?.dataset.focusKey:undefined;
    const shortcuts=this.root.querySelector('.home-screen .scene-shortcuts');
    if(shortcuts)shortcuts.replaceWith(this.renderSceneShortcuts());
    const page=this.root.querySelector('.home-screen .scene-dashboard');
    if(page&&this.roomId==='@scenes'){const next=this.renderHomeScenes();if(next!==page)page.replaceWith(next);}
    if(active)[...this.root.querySelectorAll<HTMLElement>('[data-focus-key]')].find(node=>node.dataset.focusKey===active&&!node.matches(':disabled'))?.focus({preventScroll:true});
  }
  private writeSceneDevice(device:Device,intent:HomeCardIntent):void{
    this.activateHomeCard(device,intent);
  }

  private async loadHomeCards(idsToRefresh?:string[]):Promise<void>{
    if(!idsToRefresh)this.scheduleCardPresentations(true);
    const snapshot=this.snapshot;if(!snapshot)return;
    if(this.homeCardsRequest?.homeId===snapshot.homeId&&this.homeCardsRequest.generation===snapshot.generation)return this.homeCardsRequest.promise;
    const epoch=this.homeEpoch,version=this.homeCardOps.version,propertyVersion=this.propertyOps.version;
    const current=()=>epoch===this.homeEpoch&&this.snapshot?.homeId===snapshot.homeId&&this.snapshot.generation===snapshot.generation;
    const request={homeId:snapshot.homeId,generation:snapshot.generation,promise:Promise.resolve()};
    this.homeCardsRequest=request;
    request.promise=(async()=>{
      try{
        const report=await this.transport.homeCards(snapshot.homeId,snapshot.generation,idsToRefresh);
        if(!current())return;
        if(report.homeId!==snapshot.homeId||report.generation!==snapshot.generation)throw Error('快捷状态与当前家庭不匹配。');
        const ids=new Set(snapshot.devices.map(device=>device.did));
        const superseded=(did:string)=>{const op=this.homeCardOps.get(did);return !!op&&(op.pending||op.settledRevision>version);};
        const statuses=new Map((this.homeCards?.statuses??[]).filter(status=>ids.has(status.did)).map(status=>[status.did,status]));
        const cards=new Map((this.homeCards?.cards??[]).filter(card=>ids.has(card.did)).map(card=>[card.did,card]));
        const latest=new Set<string>();
        for(const status of report.statuses??[]){const old=statuses.get(status.did);if(ids.has(status.did)&&!superseded(status.did)&&(status.revision??0)>=(old?.revision??0)){statuses.set(status.did,retainConfirmedStatus(old,status));latest.add(status.did);}}
        const reported=new Set(report.cards.map(card=>card.did));
        const statusesByDid=new Map(report.statuses?.map(status=>[status.did,status]));
        for(const did of latest)if(!reported.has(did)){cards.delete(did);this.switchGroups.get(did)?.dispose();this.switchGroups.delete(did);}
        for(const card of report.cards){
          const old=cards.get(card.did),status=statusesByDid.get(card.did);
          if(ids.has(card.did)&&!superseded(card.did)&&(!status||latest.has(card.did))&&(card.group?.revision??Infinity)>=(old?.group?.revision??0)){cards.set(card.did,card);latest.add(card.did);}
        }
        for(const device of snapshot.devices)if(!device.online){if(statuses.delete(device.did)||cards.has(device.did))latest.add(device.did);cards.delete(device.did);}
        this.homeCards={...report,cards:[...cards.values()],statuses:[...statuses.values()]};this.homeCardsReadVersion=version;this.homeCardsPropertyReadVersion=propertyVersion;
        this.homeCardChanged(latest);
      }catch(error){if(current()){this.handleSessionError(normalizeError(error));if(idsToRefresh)throw error;}}
      finally{if(this.homeCardsRequest===request)this.homeCardsRequest=undefined;}
    })();
    return request.promise;
  }
  private displayedHomeCard(device:Device):HomeCardEntry|undefined{
    // 共享设备没有本地卡片配置，用开关通道的读数合成一张电源卡：
    // 这样首页卡片上的圆形开关、状态圆点、高亮都和自己家庭的卡片同一套。
    const shared=this.sharedEntry(device.did);
    if(shared)return this.sharedCardDisplay(shared);
    const card=this.cardIndex.find(this.homeCards?.cards,device.did);if(!card)return;
    if(card.group)return this.switchGroupSession(card)?.display;
    const external=this.widgetIntents.get(device.did);if(external&&!this.homeCardOps.get(device.did)?.pending&&!this.propertyOps.get(this.operationKey(device.did,card.binding.siid,card.binding.piid))?.pending)return cardDisplay(card,device,external,true);
    if(card.kind==='power'){const key=this.operationKey(device.did,card.binding.siid,card.binding.piid),op=this.propertyOps.get(key);if(op){const state=this.propertyOps.display(key,card.selected,this.homeCardsPropertyReadVersion);return cardDisplay(card,device,state.value===true?'on':state.value===false?'off':undefined,!!state.phase);}}
    if(card.kind==='curtain'&&device.model==='xiaomi.curtain.acn009'){const op=this.propertyOps.get(this.operationKey(device.did,2,5));if(op?.pending)return {...card,selected:Number(op.target)>0,action:'pause'};}
    const state=this.homeCardOps.display(card.did,cardReportedIntent(card),this.homeCardsReadVersion);
    return cardDisplay(card,device,state.value,!!state.phase);
  }
  /** 共享设备的合成卡片：通道还没读到时只显示在线圆点，读到后就是一张标准电源卡。 */
  private sharedCardDisplay(entry:SharedDeviceEntry):HomeCardEntry|undefined{
    const {device}=entry,state=this.sharedSwitches[device.did];
    // 共享摄像头没有整机电源开关：合成电源卡会在卡片上多出一个绿色开关，
    // 点它既不能控制画面也容易和摄像头入口混淆。监控只保留打开入口。
    if(monitorEligible(device))return undefined;
    if(!state)return undefined;
    const reason=device.sharedReadOnly?'对方未共享控制权限':device.online?null:'设备离线';
    return {did:device.did,kind:'power',selected:state.on,enabled:!reason,reason,visible:true,highlight:false,
      binding:{siid:state.siid,piid:state.piid},action:state.on?'off':'on',cardType:0};
  }
  private activateHomeCard(device:Device,intent:HomeCardIntent):void{
    // 共享设备的写入必须带它自己的家庭 id，不能借当前家庭的上下文。
    const shared=this.sharedEntry(device.did);
    if(shared){
      if(intent!=='on'&&intent!=='off')return;
      if(this.arrangement||this.context||this.settingsOpen||!this.snapshot)return;
      if(device.sharedReadOnly){this.uiNotice={tone:'error',title:'对方没有共享这台设备的控制权限'};this.render();return;}
      if(!device.online||!this.sharedSwitches[device.did])return;
      this.uiNotice=undefined;
      void this.setSharedSwitch(shared,intent==='on');
      return;
    }
    const card=this.displayedHomeCard(device);
    if(!card?.enabled||this.arrangement||this.context||!this.snapshot)return;
    this.uiNotice=undefined;
    if(card.group){if(intent==='on'||intent==='off')this.switchGroupSession(card)?.write(intent==='on');return;}
    if(card.kind==='power'){
      if(!['on','off'].includes(intent))return;
      const key=this.operationKey(device.did,card.binding.siid,card.binding.piid);
      this.propertyContexts.set(key,{context:{homeId:this.snapshot.homeId,generation:this.snapshot.generation,did:device.did},homeEpoch:this.homeEpoch,homePower:true,homeCamera:cameraPageEligible(device)&&!isCloudDoorbell(device.model)});
      this.propertyOps.setActive(true);this.propertyOps.write(key,intent==='on',this.cardIndex.find(this.homeCards?.cards,device.did)?.selected??false);return;
    }
    if(card.kind==='curtain'&&device.model==='xiaomi.curtain.acn009'){const key=this.operationKey(device.did,2,5);if(intent==='pause'){this.curtainMotions.get(JSON.stringify({homeId:this.snapshot.homeId,generation:this.snapshot.generation,did:device.did}))?.pause();this.propertyOps.cancel(key,false);this.homeCardOps.write(device.did,'pause',null);}else{this.propertyContexts.set(key,{context:{homeId:this.snapshot.homeId,generation:this.snapshot.generation,did:device.did},homeEpoch:this.homeEpoch,homeCurtain:true});const actual=numericValue(findProperty(this.confirmedPanels.get(device.did),['curtain'],['current-position']));this.propertyOps.write(key,intent==='open'?100:0,actual??(card.selected?100:0));const c={homeId:this.snapshot.homeId,generation:this.snapshot.generation,did:device.did},motionKey=JSON.stringify(c),motion=this.curtainMotions.get(motionKey)??new CurtainMotion();this.curtainMotions.set(motionKey,motion);motion.update(motionKey,{position:actual??(card.selected?100:0),target:intent==='open'?100:0,journey:numericValue(findProperty(this.confirmedPanels.get(device.did),['curtain'],['whole-journey-time'])),pending:true,revision:this.propertyOps.get(key)?.revision});return;}}
    this.homeCardOps.write(device.did,intent,cardReportedIntent(card));
  }

  private homeCardChanged(affected?:ReadonlySet<string>):void{
    // 卡片读数刚变过，顺手补一次看板采样（10 秒节流）：启动时第一帧就能出数，
    // 不用等到 30 秒定时器那一拍。
    if(Date.now()-this.dashboardSampledAt>10_000)this.sampleDashboard();
    // Card-only broadcasts cannot change settings or account UI. In particular,
    // waking a widget must not replace an unsubmitted settings input.
    if(this.settingsOpen||this.accountOpen)return;
    if(this.workPaused){this.resourceRenderPending=true;return;}
    if(this.homeContentLoading)return;
    if(this.drag.active||this.sceneDrag.active){this.deferredRender=true;return;}
    if(this.roomId!=='@scenes'&&this.preferences.view?.splitSwitches&&!this.context&&!this.settingsOpen&&!this.arrangement){
      const grid=this.root.querySelector('.device-grid');
      if(grid){
        const current=[...grid.querySelectorAll<HTMLElement>(':scope > .device-card')].map(card=>card.dataset.deviceId).sort();
        const next=this.filteredDevices().map(device=>device.did).sort();
        if(current.length!==next.length||current.some((id,index)=>id!==next[index])){this.render();return;}
      }else if(this.filteredDevices().length&&this.root.querySelector('.home-screen')){this.render();return;}
    }
    const settled=this.homeCardOps.lastSettled;
    if(settled&&settled.settledRevision>this.homeCardNoticeRevision){
      this.homeCardNoticeRevision=settled.settledRevision;
      if(settled.outcome==='rejected'){this.uiNotice=undefined;this.render();}
    }
    for(const card of this.root.querySelectorAll<HTMLElement>('.device-grid > .device-card')){
      if(affected&&!affected.has(card.dataset.deviceId??''))continue;
      const device=this.deviceIndex.find(this.snapshot?.devices,card.dataset.deviceId);if(!device)continue;
      const state=this.displayedHomeCard(device),operation=this.homeCardOps.get(device.did);
      const caption=card.querySelector('.device-room'),text=this.deviceCardCaption(device);if(caption&&caption.textContent!==text)caption.textContent=text;
      // 高亮=真的在工作：电源开关卡片是 is-active，其余设备（剩余时间/工作态读数）
      // 用 is-working，两者共用同一套背景样式，大卡片也生效。
      card.classList.toggle('is-active',cardActive(state,device));
      card.classList.toggle('is-working',deviceCardWorking(device,this.homeCards?.statuses));
      card.dataset.shortcutPending=String(!!operation?.pending);
      const old=card.querySelector('.device-status');
      if(old)updateHomeShortcut(old,device,state,!!operation?.pending||!!(state?.kind==='power'&&this.propertyOps.get(this.operationKey(device.did,state.binding.siid,state.binding.piid))?.pending),intent=>this.activateHomeCard(device,intent));
    }
    const home=this.root.querySelector<HTMLElement>('.home-screen');
    if(home){home.dataset.homeCardsReady=String(!!this.homeCards);home.dataset.quickPending=String(this.homeCardOps.pendingCount+this.propertyOps.pendingCount);}
    this.updateHomeScenes();
  }
  private async homeCardRequest(did:string,value:Json,read:boolean):Promise<PropertyReply>{
    const snapshot=this.snapshot,epoch=this.homeEpoch;
    if(!snapshot)throw {kind:'staleContext',message:'家庭已经切换。'};
    const context={homeId:snapshot.homeId,generation:snapshot.generation,did};
    const current=()=>epoch===this.homeEpoch&&this.snapshot?.homeId===context.homeId&&this.snapshot.generation===context.generation;
    try{
      const result=await(read?this.transport.confirmHomeCard(context,value as HomeCardIntent):this.transport.changeHomeCard(context,value as HomeCardIntent));
      if(!current())throw {kind:'staleContext',message:'家庭已经切换。'};
      if(result.card&&result.card.did!==did)throw {kind:'protocol',message:'快捷控制返回的设备不匹配。'};
      if(result.status&&result.status.did!==did)throw {kind:'protocol',message:'设备状态返回的设备不匹配。'};
      if(result.card&&this.homeCards)this.homeCards={...this.homeCards,cards:this.homeCards.cards.map(card=>card.did===did?result.card!:card)};
      if(this.homeCards&&result.status!==undefined)this.homeCards={...this.homeCards,statuses:[...(this.homeCards.statuses??[]).filter(status=>status.did!==did),...(result.status?[result.status]:[])]};
      // 开关动作落地后立刻对一次功率：返回值里已经带了新读数就当场改进合计，
      // 还没报上来（灯要亮起来才有功率）就交给 watchCardPower 隔几秒追读。
      if(!read){
        const watts=cardPowerWatts(result.status??undefined);
        if(watts!=null)this.applyDevicePower(did,watts);
        if(value==='on'||value==='off')this.watchCardPower(did);
      }
      return {outcome:result.verified?'confirmed':'pending',actual:result.actual??undefined,message:result.message};
    }catch(error){
      const failure=normalizeError(error);if(current())this.handleSessionError(failure);
      if(['unavailable','busy'].includes(failure.kind))return {outcome:'rejected',message:failure.message};
      throw failure;
    }
  }

  /** 音箱卡片的播放状态只取云端已确认的详情；没有报告就不加颜色。 */
  private speakerPlaybackFor(device:Device):ReturnType<typeof speakerPlayback>|undefined{
    if(!speakerMetadataSupported(device.model))return;
    const cached=this.speakerCards.get(device.did);
    return cached?speakerPlayback(cached.player):undefined;
  }
  private speakerCardCaption(device:Device):string|undefined{
    const playback=this.speakerPlaybackFor(device);
    if(!playback||playback==='unknown')return;
    const room=device.roomName||this.currentHome()?.rooms.find(entry=>entry.id===device.roomId)?.name||'未分配房间';
    // 卡片行宽只够一行：有曲目就只放歌名（不带歌手、不带状态词），
    // 播放/暂停仍靠 data-playback 的小圆点与配色表达；没有曲目才退回状态文案。
    const player=this.speakerCards.get(device.did)?.player;
    const title=player?.hasSong?player.title?.trim():undefined;
    return `${room} | ${title||speakerStatusLabel(playback)}`;
  }
  private patchSpeakerCards():void{
    const devices=this.filteredDevices();
    for(const card of this.root.querySelectorAll<HTMLElement>('.home-screen .device-card[data-speaker]')){
      const did=card.dataset.deviceId,device=did?devices.find(entry=>entry.did===did):undefined;
      if(!device)continue;
      const caption=this.deviceCardCaption(device),target=card.querySelector<HTMLElement>('.device-room');
      if(target&&target.textContent!==caption)target.textContent=caption;
      const playback=this.speakerPlaybackFor(device);
      if(playback&&playback!=='unknown')card.dataset.playback=playback;else delete card.dataset.playback;
    }
  }
  private readMusicSpeaker():string|undefined{
    try{return localStorage.getItem('mijia.music-speaker.v1')??undefined;}catch{return undefined;}
  }
  private writeMusicSpeaker(did:string):void{
    try{localStorage.setItem('mijia.music-speaker.v1',did);}catch{/* 存不下也不影响这次使用。 */}
  }
  /** 当前家庭里能用播放器协议控制的音箱。 */
  private speakerDevices():Device[]{
    const snapshot=this.snapshot;
    if(!snapshot||!this.session?.loggedIn)return [];
    return snapshot.devices.filter(device=>speakerMetadataSupported(device.model));
  }
  private musicDevice(did:string|undefined):Device|undefined{
    return did?this.speakerDevices().find(device=>device.did===did):undefined;
  }
  private musicContext(device?:Device):DeviceContext|undefined{
    const snapshot=this.snapshot,target=device??this.musicDevice(this.musicSpeakerDid);
    if(!snapshot||!this.session?.loggedIn||!target)return;
    return {homeId:snapshot.homeId,generation:snapshot.generation,did:target.did};
  }
  private musicView():{devices:{did:string;name:string;room:string;online:boolean}[];selectedDid?:string;player?:SpeakerPlayer;lyrics?:{key?:string;loading:boolean;report?:SpeakerLyrics|null;error?:string;at?:number};error?:string}{
    const devices=this.speakerDevices().map(device=>({
      did:device.did,name:device.name||device.model,
      room:this.currentHome()?.rooms.find(room=>room.id===device.roomId)?.name??'',online:device.online,
    }));
    if(devices.length&&(!this.musicSpeakerDid||!devices.some(device=>device.did===this.musicSpeakerDid))){
      const saved=this.readMusicSpeaker();
      this.musicSpeakerDid=devices.find(device=>device.did===saved)?.did??devices.find(device=>device.online)?.did??devices[0].did;
    }
    return {devices,selectedDid:this.musicSpeakerDid,player:this.musicSpeakerDid?this.musicReports.get(this.musicSpeakerDid):undefined,lyrics:this.musicSpeakerDid?this.musicLyrics.get(this.musicSpeakerDid):undefined,error:this.musicError};
  }
  private mountMusicPanel():void{
    if(this.musicPanel||!isTauri())return;
    const container=document.querySelector<HTMLElement>('.desktop-window-actions');
    if(!container)return;
    this.musicPanel=mountMusicPanel(container,{
      view:()=>this.musicView(),
      select:did=>{this.musicSpeakerDid=did;this.writeMusicSpeaker(did);this.musicError=undefined;void this.pollMusic(true);},
      control:(action,value)=>{void this.musicControl(action,value);},
      openChanged:open=>{if(open)void this.pollMusic(true);},
    });
    // 音乐胶囊放在标题栏右侧按钮组的最前面（铃铛左侧）。
    const bell=container.querySelector('.desktop-bell-action');
    if(bell)container.insertBefore(this.musicPanel.button,bell);
  }
  /** 标题栏「立即刷新」图标：放在音乐图标旁边，点击刷新看板与设备读数。 */
  private mountTitlebarRefresh():void{
    if(this.titlebarRefresh)return;
    const container=document.querySelector<HTMLElement>('.desktop-window-actions');
    if(!container)return;
    const button=element('button','desktop-window-button desktop-title-action titlebar-refresh-action',titlebarIcon('refresh'));
    button.type='button';button.title='立即刷新';button.setAttribute('aria-label','立即刷新');
    button.addEventListener('click',()=>{if(button.classList.contains('is-refreshing'))return;button.classList.add('is-refreshing');void this.refreshDashboardAll().finally(()=>button.classList.remove('is-refreshing'));});
    const music=container.querySelector('.desktop-music-action');
    if(music?.nextSibling)container.insertBefore(button,music.nextSibling);else container.append(button);
    this.titlebarRefresh=button;
  }
  private async pollMusic(force=false):Promise<void>{
    if(!this.musicPanel||this.disposed)return;
    this.musicView();
    const context=this.musicContext();
    if(!context)return;
    if(!force&&(document.visibilityState==='hidden'||this.workPaused))return;
    if(this.musicLoading&&!force)return;
    this.musicLoading=true;
    try{
      const player=await this.transport.speakerPlayer(context);
      this.musicReports.set(context.did,player);this.musicError=undefined;
      this.ensureMusicLyrics(context.did,player);
    }catch(error){
      if(!this.musicReports.has(context.did))this.musicError=normalizeError(error).message;
    }finally{
      this.musicLoading=false;this.musicPanel?.update();this.patchSpeakerCards();
    }
  }
  /** 曲目变化时按需拉取一次歌词；同一首歌不重复请求，失败也不影响播放控制。 */
  private ensureMusicLyrics(did:string,player:SpeakerPlayer):void{
    const key=player.hasSong?`${player.audioId??''}|${player.title??''}|${player.artist??''}`:'';
    if(!key||key==='||')return;
    const existing=this.musicLyrics.get(did);
    if(existing?.key===key&&(!existing.error||Date.now()-existing.at<30000))return;
    const context=this.musicContext(this.musicDevice(did));
    if(!context)return;
    this.musicLyrics.set(did,{key,loading:true,at:Date.now()});
    this.musicPanel?.update();
    void this.transport.speakerLyrics(context).then(report=>{
      if(this.musicLyrics.get(did)?.key!==key)return;
      this.musicLyrics.set(did,{key,loading:false,report,at:Date.now()});
      this.musicPanel?.update();
    }).catch(error=>{
      if(this.musicLyrics.get(did)?.key!==key)return;
      this.musicLyrics.set(did,{key,loading:false,error:normalizeError(error).message,at:Date.now()});
      this.musicPanel?.update();
    });
  }
  /** 标题栏音乐面板的操作：切换播放/暂停、上一首/下一首、调音量。 */
  private async musicControl(action:'toggle'|'previous'|'next'|'volume',value?:number):Promise<void>{
    const device=this.musicDevice(this.musicSpeakerDid),context=this.musicContext(device);
    if(!device||!context)return;
    this.musicError=undefined;
    try{
      if(action==='volume'){
        if(typeof value!=='number'||!Number.isInteger(value)||value<0||value>100)return;
        await this.transport.changeSpeaker(context,{operation:'volume',value});
      }else if(action==='previous'||action==='next'){
        await this.transport.changeSpeaker(context,{operation:action});
      }else{
        const player=this.musicReports.get(device.did);
        if(!player)return;
        const panel=await this.transport.devicePanel(context);
        const bindings=audioBindings(device,panel);
        const track=player.status===1?bindings.pause:bindings.play;
        if(!track)throw new Error('这台音箱不支持播放控制。');
        await this.transport.runAction(context,track.action.siid,track.action.aiid,[]);
      }
      this.musicPanel?.update();
      await new Promise(resolve=>setTimeout(resolve,500));
      await this.pollMusic(true);
    }catch(error){
      this.musicError=normalizeError(error).message;this.musicPanel?.update();
    }
  }
  /** 首页停留时每 20 秒读一次音箱详情，离开首页/隐藏窗口即跳过。 */
  private startSpeakerCardPolling():void{
    if(this.speakerCardTimer)clearInterval(this.speakerCardTimer);
    this.speakerCardTimer=setInterval(()=>{void this.pollSpeakerCards();},20000);
  }
  private async pollSpeakerCards():Promise<void>{
    const snapshot=this.snapshot;
    if(!snapshot||this.disposed||this.context||this.settingsOpen||this.accountOpen||this.arrangement||this.drag.active)return;
    if(document.visibilityState==='hidden')return;
    const devices=this.filteredDevices().filter(device=>device.online&&!device.sharedReadOnly&&!this.sharedEntry(device.did)&&speakerMetadataSupported(device.model)&&(this.speakerFailures.get(device.did)??0)<3).slice(0,2);
    if(!devices.length)return;
    let changed=false;
    await Promise.all(devices.map(async device=>{
      try{
        const player=await this.transport.speakerPlayer({homeId:snapshot.homeId,generation:snapshot.generation,did:device.did});
        this.speakerFailures.delete(device.did);
        const previous=this.speakerCards.get(device.did);
        if(!previous||JSON.stringify(previous.player)!==JSON.stringify(player)){this.speakerCards.set(device.did,{at:Date.now(),player});changed=true;}
      }catch{
        this.speakerFailures.set(device.did,(this.speakerFailures.get(device.did)??0)+1);
        if(this.speakerCards.delete(device.did))changed=true;
      }
    }));
    if(changed)this.patchSpeakerCards();
  }
  private deviceCardCaption(device:Device):string {
    // 共享设备的房间 id 属于别人的家庭，用「来源家庭 · 设备房间」更清楚。
    const shared=this.sharedEntry(device.did);
    if(shared)return [shared.home.name,device.roomName].filter(Boolean).join(' · ')||'共享设备';
    const rates=this.routerRateCaption(device.did);
    if(rates)return rates;
    const playing=this.speakerCardCaption(device);
    if(playing)return playing;
    const weight=this.scaleCardCaption(device);
    if(weight)return weight;
    const status=this.homeCards?.statuses?.find(s=>s.did===device.did),intents:DisplayIntent[]=this.cardPropertyIntents(device.did);
    const template=this.templateCards?.sessions.get(device.did);
    intents.push(...this.switchGroups?.get(device.did)?.displayIntents??[],...template?.confirmedCaption(status?.revision)??[],...template?.displayIntents??[]);
    return cardCaption(device,device.roomName||this.currentHome()?.rooms.find(room=>room.id===device.roomId)?.name||'未分配房间',this.homeCards?.statuses,projectCardStatus(status,intents));
  }
  private cardPropertyIntents(did:string):DisplayIntent[]{return (this.propertyOps?.entries()??[]).flatMap(([key,op])=>{const[id,siid,piid]=JSON.parse(key)as[string,number,number];return id===did&&op.pending?[{fieldId:`${siid}:${piid}`,value:op.target,order:op.displayOrder??0}]:[];});}
  private visibleCardSize(did:string,view=this.preferences.view):CardSize{
    const draft=this.arrangement?.roomId===this.roomId?this.arrangement.sizes:undefined;
    return (draft&&Object.hasOwn(draft,did)?draft[did]:undefined)??cardSizeForRoom(view,this.roomId,did);
  }
  private renderDeviceCard(device: Device): HTMLElement {
    const shortcut=this.displayedHomeCard(device);
    const shared=this.sharedEntry(device.did);
    const open=()=>{
      if(this.arrangement){const selected=this.arrangement.selected;selected.has(device.did)?selected.delete(device.did):selected.add(device.did);this.updateArrangementChrome();return;}
      const snapshot=this.snapshot;if(!snapshot)return;
      this.cardPress.activate(card,device.did,()=>{
        if(this.snapshot?.homeId!==snapshot.homeId||this.snapshot?.generation!==snapshot.generation||this.context||this.settingsOpen||this.accountOpen||this.arrangement)return;
        void this.openPanel(device,shared?.home.id);
      });
    };
    const session=this.templateSession(device);
    const card=deviceCardView({size:this.visibleCardSize(device.did),device,shortcut,pending:!!this.homeCardOps.get(device.did)?.pending||!!this.sharedSwitches[device.did]?.pending,artwork:this.deviceArtwork(device),caption:this.deviceCardCaption(device),badge:shared?'共享':undefined,selected:this.context?.did===device.did,open,activate:intent=>this.activateHomeCard(device,intent),presentation:session?.presentation,activateControl:(id,value)=>{if(!this.arrangement&&!this.drag.active)session?.write(id,value);},working:deviceCardWorking(device,this.homeCards?.statuses)});
    if(speakerMetadataSupported(device.model)){
      card.dataset.speaker='true';
      const playback=this.speakerPlaybackFor(device);
      if(playback&&playback!=='unknown')card.dataset.playback=playback;
    }
    // 共享设备标一下来源，右上的小标签让用户知道这台不是自己家的。
    if(shared)card.dataset.shared='true';
    this.trackCardPresentation(card);
    this.homeCardBindings.set(card,JSON.stringify(device));
    this.cardPress.bind(card,device.did);
    const locked=this.preferences.view?.dragLocked!==false;
    // 共享设备不参与排列：它的顺序属于别人的家庭，写进本地视图顺序会污染自己的排布。
    if(!shared)this.drag.bind(card,device.did,locked);
    if(!shared)card.addEventListener('contextmenu',event=>{event.preventDefault();this.openDeviceMenu(device.did,event.clientX,event.clientY);});
    card.addEventListener('keydown',event=>{
      if(event.target===card&&['Enter',' '].includes(event.key)){event.preventDefault();open();return;}
      if(event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10')){event.preventDefault();if(shared)return;const rect=card.getBoundingClientRect();this.openDeviceMenu(device.did,rect.x+rect.width/2,rect.y+rect.height/2);}
      else if(!locked&&!shared&&event.altKey&&['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();const ids=[...card.closest('.device-grid')!.querySelectorAll<HTMLElement>(':scope > .device-card')].sort((a,b)=>Number(a.dataset.visualOrder)-Number(b.dataset.visualOrder)).map(c=>c.dataset.deviceId!),index=ids.indexOf(device.did),target=ids[index+(event.key==='ArrowLeft'?-1:1)];if(target)this.drag.moveByKeyboard(card,target);}
    });
    return card;
  }

  private deviceArtwork(device: Device, className = '', switchCount = 3,product=false): HTMLElement {
    return renderDeviceArtwork(device,className,switchCount,product);
  }

  private clearPanel(): void {
    this.toiletSetting=undefined;
    this.bathHeater.close();
    this.ceilingFan.close();
    this.fryer.close();this.fryerView={};
    this.cooking.close();this.cookingView=undefined;this.cookingEditor={};
    this.kitchenCycleView=undefined;this.kitchenCycleReadAt=undefined;
    this.vacuum.close();
    this.specVacuum.close();
    this.doorbell.close();
    this.doorbellPlayer?.dispose();
    this.irRemote.close();
    this.fridgeCommands.close();
    this.dispenserCommands.close();this.dispenserView={page:'home'};
    this.dispenserSelfCheck.close();this.dispenserSterilization.close();
    this.dispenserReminders.close();this.dispenserReminderView={page:'settings'};
    this.airerCommands.close();this.airerView={page:'home'};
    this.specAirerCommands.close();
    this.router.close();
    
    
    
    
    
    this.purifierGuide?.dispose();this.purifierGuide=undefined;
    this.purifierOptions.close();
    this.purifierView=newPurifierView();
    this.deviceOpening.cancel();
    this.washerRuntimeCommands.close();
    this.washerCommands.reset();this.washerReservationOpen=false;
    this.washerRuntimeConfirmation=undefined;clearTimeout(this.washerRuntimeExitTimer);this.washerRuntimeExitTimer=undefined;
    this.washerConfig=undefined;this.washerLoading=false;this.washerReadAt=undefined;
    this.washerView='home';this.washerProgramBack='home';this.washerDraft=undefined;this.washerSelectedProgram=undefined;
    this.washerDrum=undefined;
    this.deviceMenu=undefined;
    this.lightTabs.clear();
    if (this.panelRefreshTimer) clearTimeout(this.panelRefreshTimer);
    if (this.uiResourcesRefreshTimer) clearTimeout(this.uiResourcesRefreshTimer);
    this.uiResourcesRefreshTimer = undefined; this.uiResourcesRequest = undefined;
    this.uiResources = undefined; this.uiResourcesError = undefined; this.uiResourcesRefreshAttempts = 0;
    this.panelDrafts.clear();
    this.linkedPanels.clear(); this.linkedErrors.clear();
    this.sensorHistory = undefined; this.historyLoading = false; this.historyError = undefined; this.historyReadAt = 0;
    this.energyData=undefined;this.energyLoading=false;this.energyError=undefined;this.energyReadAt=0;++this.energyEpoch;
    this.presentationRoute.reset();
    this.deviceDataPresented=false;
    this.cameraPlayer?.dispose();
    ++this.panelEpoch; this.context = undefined; this.panelDevice = undefined; this.panel = undefined; this.panelError = undefined;
    this.panelNotice = undefined; this.panelLoading = false; this.controlBusy = false;
    this.panelIsCached=false;this.panelCachedAt=null;this.panelHasCachedState=false;
    this.speaker.close();
    this.scaleHistory.close();
    this.curtainMotion.detach();
  }

  private closePanel(): void { if(this.purifierView.draft&&!this.purifierCommands.pending){this.purifierView.confirm='leave';this.render(true);return;}const did=this.context?.did,foreign=this.context&&this.snapshot&&this.context.homeId!==this.snapshot.homeId;const powerSeen=this.dashboardPowerSeen;this.dashboardPowerSeen=false;this.clearPanel(); this.render();void this.loadHomeCards();if(powerSeen)void this.loadDashboardHistory(true);if(foreign)void this.households.load(true);[...this.root.querySelectorAll<HTMLElement>('.device-card')].find(card=>card.dataset.deviceId===did)?.querySelector<HTMLButtonElement>('.device-card-open')?.focus({preventScroll:true}); }
  private backFromWasherRuntime():void{
    this.washerView='home';this.washerRuntimeConfirmation=undefined;
    clearTimeout(this.washerRuntimeExitTimer);this.washerRuntimeExitTimer=undefined;this.render(true);
    this.root.querySelector<HTMLElement>('[data-focus-key=washer-runtime-entry]')?.focus({preventScroll:true});
  }
  private backFromWasherFunctions():void{
    const program=this.washerView==='program',name=this.washerDraft?.program;
    this.washerView=program?this.washerProgramBack:'home';
    this.washerDraft=undefined;this.washerSelectedProgram=undefined;this.washerCommands.reset();this.washerReservationOpen=false;this.render(true);
    const selector=program&&name?`[data-program="${CSS.escape(name)}"]`:'[data-focus-key=washer-more-entry]';
    this.root.querySelector<HTMLElement>(selector)?.focus({preventScroll:true});
  }

  private deviceCacheKey(device:Device,context:DeviceContext):string{return JSON.stringify([PRESENTATION_VERSION,this.session?.region,this.session?.userId,context.homeId,context.generation,context.did,device.model,device.specType,device.controlGroup,device.controlServiceId,device.unsupportedReason]);}
  private rememberDevice(panel:DevicePanel):void{
    const device=this.deviceIndex.find(this.snapshot?.devices,panel.did);if(!device||!this.context)return;
    const key=this.deviceCacheKey(device,{...this.context,did:panel.did}),previous=this.devicePreviewCache.get(key);
    this.devicePreviewCache.delete(key);this.devicePreviewCache.set(key,{panel,cachedAt:Date.now()/1000,hasCachedState:panel.services.some(s=>s.properties.some(p=>p.code===0||!!p.lastReported)),washerConfig:panel.did===this.context.did?this.washerConfig:previous?.washerConfig,at:Date.now()});
    if(this.devicePreviewCache.size>64)this.devicePreviewCache.delete(this.devicePreviewCache.keys().next().value!);
  }
  private deviceContentReady():void{
    if(this.panelError||this.panel&&(presentationReady(this.currentDevice(),this.panel)||!this.panelLoading))this.deviceOpening.ready();
  }

  /** The scale page owns its own loading surface, so a failed or slow read must
   * never abort the shared panel request that follows it. */
  private openScale(context:DeviceContext,model:string):void{
    queueMicrotask(()=>{
      if(!sameContext(context,this.context))return;
      void this.scaleHistory.open(context,model).catch(error=>{
        if(sameContext(context,this.context))this.handleSessionError(normalizeError(error));
      }).finally(()=>{
        if(sameContext(context,this.context))this.deviceOpening.ready();
      });
      // Health data is account-scoped: load once per scale page open, best-effort.
      if(!this.healthData.data&&!this.healthData.loading)this.healthData.load();
    });
  }

  private deviceFailureStage(error:unknown):HTMLElement{
    const device=this.currentDevice();
    const back=button('','page-icon-button',()=>this.closePanel(),'back');
    back.setAttribute('aria-label','返回家庭');
    const page=element('section','device-page page-device-failure',
      element('header','device-page-header',back,element('div','device-page-title',element('h2','',device?.name??'设备'))),
      element('div','device-page-scroll',element('p','device-page-error',
        `这个设备的页面没有加载成功：${normalizeError(error).message}`)));
    page.dataset.presentationTemplate='failure';
    return element('div','device-stage',page);
  }

  private async openPanel(device: Device, homeId?: string): Promise<void> {
    if (!this.snapshot) return;
    this.stalePanelRecovery=0;
    this.clearPanel();
    // 共享家庭里的设备要用它自己家庭的控制上下文，不能借当前家庭。
    const context = { homeId: homeId ?? this.snapshot.homeId, generation: this.snapshot.generation, did: device.did };
    this.panelDevice = device;
    const epoch = this.panelEpoch;
    const readVersion=this.propertyOps.version;
    this.context = context; this.panelLoading = true;
    this.propertyOps.setActive(true);
    const detail=applianceDetailCategory(device);
    if(unavailableApplianceDetail(detail,device.model)||bluetoothOnlyDetail(device)){this.panelLoading=false;this.render();return;}
    if(detail==='scale')this.openScale(context,device.model);
    if(isIrRemote(device.model)){this.panelLoading=false;this.deviceOpening.begin();this.irRemote.bind(context,device.model,JSON.stringify([this.session?.region,this.session?.userId]));void this.irRemote.read();this.render();return;}
    if(device.model===vacuumModel){this.panelLoading=false;this.deviceOpening.begin();this.vacuum.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));void this.vacuum.read();this.render();return;}
    const cached=this.devicePreviewCache.get(this.deviceCacheKey(device,context));
    if(cached&&Date.now()-cached.at<300000){this.panel=this.projectPanel(cached.panel,-1);this.linkedPanels.set(context.did,this.panel);this.panelIsCached=true;this.panelCachedAt=cached.cachedAt;this.panelHasCachedState=cached.hasCachedState;this.washerConfig=cached.washerConfig;}
    if(!presentationReady(device,this.panel))this.deviceOpening.begin();this.render();
    const freshRequest=this.transport.devicePanel(context);
    if(device.online&&routerPageEligible(device,this.panel)){this.router.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));void this.router.load(context);}
    if(speakerMetadataSupported(device.model)&&device.online){this.speaker.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));void this.speaker.read();}
    if(device.model===bathHeaterModel){this.bathHeater.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));void this.bathHeater.read();}
    if(device.model===fryerModel){this.fryer.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));void this.fryer.read();}
    if(device.model===ceilingFanModel){this.ceilingFan.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));void this.ceilingFan.read();}
    if(isCloudDoorbell(device.model)){this.doorbell.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));void this.doorbell.read();}
    // Resource acquisition must never serialize or gate device state/preview.
    void this.loadDeviceUiResources(context, epoch);
    if(device.model==='midjd8.washer.42')void this.loadWasherConfig(context,epoch);
    void this.transport.devicePreview(context).then(preview=>{
      if(epoch!==this.panelEpoch||!sameContext(context,this.context)||!this.panelLoading)return;
      if(preview.panel.did!==context.did||preview.panel.model!==device.model)return;
      if(presentationReady(device,this.panel)&&!presentationReady(device,preview.panel))return;
      this.panel=this.projectPanel(preview.panel,-1);this.linkedPanels.set(context.did,this.panel);
      this.panelIsCached=true;this.panelCachedAt=preview.cachedAt;this.panelHasCachedState=preview.hasCachedState;this.rememberDevice(preview.panel);this.deviceContentReady();this.render(true);
    }).catch(()=>{/* The authoritative state request reports any failure. */});
    try {
      const panel = await freshRequest;
      if (epoch !== this.panelEpoch || !sameContext(context, this.context)) return;
      if (panel.did !== context.did) throw new Error('设备返回数据不匹配，请重新打开设备。');
      this.acceptPanel(panel,readVersion,false,Date.now()); this.panelLoading = false;
      if(vacuumPageEligible(device,panel))this.specVacuum.bind(context,JSON.stringify([this.session?.region,this.session?.userId]),panel,
        device.online&&specVacuumMapEligible(panel));
      if(device.model!==airerModel&&airerPageEligible(device,panel))this.specAirerCommands.bind(device,context,JSON.stringify([this.session?.region,this.session?.userId]),panel);
      if(device.model!=='midjd8.washer.42'&&washerPageEligible(device,panel)&&!isDryerPanel(panel)&&!washerDrums(panel).length)void this.loadWasherConfig(context,epoch);
      this.panelIsCached=false;this.panelHasCachedState=false;this.deviceContentReady();this.render(true);
      if (panelLayout(device, panel) === 'temperature-humidity-sensor') void this.loadSensorHistory(context, epoch);
      if(energySupported(device,panel))this.loadEnergy({period:'week',date:dateKey(new Date())});

      await this.loadLinkedPanels(context, epoch); this.schedulePanelRefresh();
    } catch (error) {
      if (epoch !== this.panelEpoch || !sameContext(context, this.context)) return;
      this.panelLoading = false; this.panelError = normalizeError(error); this.handleSessionError(this.panelError); this.deviceContentReady();this.render();
    }
  }

  private loadDeviceUiResources(context: DeviceContext, epoch: number): Promise<void> {
    if (this.uiResourcesRequest?.epoch === epoch) return this.uiResourcesRequest.promise;
    const current = (): boolean => epoch === this.panelEpoch && sameContext(context, this.context);
    if (!current()) return Promise.resolve();
    if (this.uiResourcesRefreshTimer) clearTimeout(this.uiResourcesRefreshTimer);
    this.uiResourcesRefreshTimer = undefined;
    let retry = false;
    const promise = this.transport.deviceUiResources(context).then(resources => {
      if (!current()) return;
      if (resources.did !== context.did || resources.model !== this.currentDevice()?.model) {
        this.uiResourcesError = '页面资源与当前设备不匹配，已忽略。'; return;
      }
      this.uiResources = resources; this.uiResourcesError = undefined;
      retry = resources.cacheState === 'stale';
      if (!this.editing()) this.render(true);
    }).catch(error => {
      if (!current()) return;
      const failure = normalizeError(error);
      if (failure.kind === 'authExpired') { this.handleSessionError(failure); return; }
      this.uiResourcesError = `页面配置暂未更新：${failure.message}`;
      retry = failure.retryable;
      // A layout failure does not remove a working device panel or show a new
      // blocking dialog. The existing capability/visual adapter remains usable.
      if (!this.editing()) this.render(true);
    }).finally(() => {
      if (!current()) return;
      this.uiResourcesRequest = undefined;
      if (retry && this.uiResourcesRefreshAttempts < 3) {
        const delay = [750, 2000, 5000][this.uiResourcesRefreshAttempts++];
        this.uiResourcesRefreshTimer = setTimeout(() => {
          this.uiResourcesRefreshTimer = undefined;
          if (current()) void this.loadDeviceUiResources(context, epoch);
        }, delay);
      }
    });
    this.uiResourcesRequest = { epoch, promise };
    return promise;
  }

  private async loadWasherConfig(context:DeviceContext,epoch:number):Promise<void>{
    const current=()=>epoch===this.panelEpoch&&sameContext(context,this.context)&&!!this.currentDevice()?.model.includes('.washer.');
    if(!current()||this.washerLoading)return;this.washerLoading=true;
    try{
      const report=await this.transport.washerConfig(context);if(!current())return;
      if(report.did!==context.did||report.model!==this.currentDevice()?.model)throw Error('洗涤程序与设备不匹配。');this.washerConfig=report;if(this.panel)this.rememberDevice(this.panel);
    }catch(error){if(current())this.handleSessionError(normalizeError(error));}
    finally{if(current()){this.washerLoading=false;this.deviceContentReady();if(!this.editing())this.render(true);}}
  }
  private closeWasherOrder():void{
    this.washerReservationOpen=false;this.render(true);
    this.root.querySelector<HTMLElement>('[data-focus-key=washer-program-order]')?.focus({preventScroll:true});
  }

  private stalePanelRecovery=0;
  /** 家庭 generation 变了但账号和同一个家庭还在：重载家庭、用新 generation 重开设备页，
   *  这样「家庭或账号已经切换」不再要求用户手动关掉再打开。返回 true 表示已在恢复。 */
  private recoverStalePanel(context:DeviceContext,epoch:number):boolean{
    if(this.stalePanelRecovery>=2||!this.session?.loggedIn||!this.selectedHomeId)return false;
    const homeId=context.homeId;
    // 只恢复自己家庭的 context；共享设备用的是施主家庭，重载会把它清掉，交给用户重试。
    if(homeId!==this.snapshot?.homeId)return false;
    ++this.stalePanelRecovery;
    const device=this.currentDevice();
    void this.selectHome(homeId).then(()=>{
      if(epoch!==this.panelEpoch||!device||this.snapshot?.homeId!==homeId)return;
      const fresh=this.deviceIndex.find(this.snapshot.devices,device.did)??device;
      void this.openPanel(fresh,homeId);
    }).catch(()=>{/* 恢复失败就维持原错误态，下一次读取会再次呈现。 */});
    return true;
  }
  private panelSecondaryReadAt=0;
  private async readProperties(automatic = false, stateOnly = false): Promise<void> {
    if (automatic&&this.backgroundPaused() || !this.context || this.panelLoading || this.controlBusy) return;
    const context = { ...this.context }; const epoch = this.panelEpoch;
    const washerReadVersion=this.washerRuntimeCommands.version;
    const fridgeReadVersion=this.fridgeCommands.version,airerReadVersion=this.airerCommands.version;
    const dispenserReadVersion=this.dispenserCommands.version;
    const sterilizationReadVersion=this.dispenserSterilization.version;
    const selfCheckReadVersion=this.dispenserSelfCheck.version;
    const reminderReadVersion=this.dispenserReminders.version;
    if (!automatic && (!this.uiResources || this.uiResources.cacheState === 'stale')) void this.loadDeviceUiResources(context, epoch);
    const readVersion=this.propertyOps.version;
    this.panelLoading = true; this.panelError = undefined;
    if (!automatic) { this.panelNotice = undefined; this.render(); }
    try {
      const panel = await (stateOnly?this.transport.observeProperties(context):this.transport.readProperties(context));
      if (epoch !== this.panelEpoch || !sameContext(context, this.context)) return;
      if (panel.did !== context.did) throw new Error('设备返回数据不匹配，请重新打开设备。');
      this.panelLoading = false;
      if(washerPageEligible(this.currentDevice(),panel)&&washerReadVersion!==this.washerRuntimeCommands.version){this.render(true);return;}
      if(this.currentDevice()?.model===airerModel&&airerReadVersion!==this.airerCommands.version||this.currentDevice()?.model===fridgeModel&&fridgeReadVersion!==this.fridgeCommands.version){this.render(true);return;}
      if(this.currentDevice()?.model===dispenserModel&&(dispenserReadVersion!==this.dispenserCommands.version||sterilizationReadVersion!==this.dispenserSterilization.version||selfCheckReadVersion!==this.dispenserSelfCheck.version||reminderReadVersion!==this.dispenserReminders.version)){this.render(true);return;}
      if (!automatic || !this.editing(stateOnly) || this.observingSterilization() || this.observingSelfCheck()) {
        this.acceptPanel(panel,readVersion,stateOnly,Date.now());this.panelIsCached=false;this.panelHasCachedState=false;this.propertyOps.resume();this.render(true);
        if(stateOnly&&Date.now()-this.panelSecondaryReadAt<10_000)return;
        this.panelSecondaryReadAt=Date.now();
        await this.loadLinkedPanels(context, epoch);
        const device = this.currentDevice();
        if (device && panelLayout(device, panel) === 'temperature-humidity-sensor' && this.historyError?.retryable !== false && Date.now() - this.historyReadAt >= 300000) void this.loadSensorHistory(context, epoch);
        if(device&&energySupported(device,panel)&&!this.energyLoading&&Date.now()-this.energyReadAt>=300000)this.loadEnergy({period:'week',date:dateKey(new Date())});
      }
    } catch (error) {
      if (epoch !== this.panelEpoch || !sameContext(context, this.context)) return;
      this.panelLoading = false;
      const failure=normalizeError(error);this.handleSessionError(failure);
      if(stateOnly)return;
      // 后端 generation 变化时旧 context 会一直报 staleContext。账号和家庭都还在时，
      // 静默重载当前家庭拿到新 generation 并重开这台设备，别让用户手动「重新打开设备」。
      if(failure.kind==='staleContext'&&this.recoverStalePanel(context,epoch))return;
      this.panelError = failure;if (!automatic || !this.editing()) this.render();
    } finally {
      if (epoch === this.panelEpoch && sameContext(context, this.context)) this.schedulePanelRefresh();
    }
  }

  private async loadSensorHistory(context: DeviceContext, epoch: number): Promise<void> {
    if (this.historyLoading || epoch !== this.panelEpoch || !sameContext(context, this.context)) return;
    this.historyLoading = true; this.historyReadAt = Date.now(); this.historyError = undefined; this.render();
    try {
      const data = await this.transport.sensorHistory(context);
      if (epoch !== this.panelEpoch || !sameContext(context, this.context)) return;
      if (data.did !== context.did || data.model !== this.currentDevice()?.model) throw new Error('历史记录与当前设备不匹配，请重新打开设备。');
      this.sensorHistory = data;
    } catch (error) {
      if (epoch !== this.panelEpoch || !sameContext(context, this.context)) return;
      this.historyError = normalizeError(error); this.handleSessionError(this.historyError);
    } finally {
      if (epoch === this.panelEpoch && sameContext(context, this.context)) { this.historyLoading = false; this.render(); }
    }
  }

  private loadEnergy(selection:EnergySelection):void {
    if(!this.context)return;
    this.energyData=undefined;this.energyLoading=true;this.energyError=undefined;this.energyReadAt=Date.now();
    const request=++this.energyEpoch,epoch=this.panelEpoch,context={...this.context};
    const current=()=>request===this.energyEpoch&&epoch===this.panelEpoch&&sameContext(context,this.context);
    this.render();void(async()=>{
      try{const data=await this.transport.outletEnergy(context,selection);if(!current())return;
        if(data.did!==context.did||data.model!==this.currentDevice()?.model||data.selection.period!==selection.period||data.selection.date!==selection.date)throw Error('统计记录与当前设备或周期不匹配，请重试。');this.energyData=data;
      }catch(error){if(!current())return;this.energyError=normalizeError(error);this.handleSessionError(this.energyError);}
      finally{if(current()){this.energyLoading=false;this.render();}}
    })();
  }

  private async loadLinkedPanels(context: DeviceContext, epoch: number): Promise<void> {
    const readVersion=this.propertyOps.version;
    const device = this.currentDevice();
    if (!device) return;
    const layout = panelLayout(device, this.panel);
    if (layout !== 'switch' && layout !== 'light-group') return;
    const devices = this.snapshot?.devices ?? [];
    const children = layout === 'switch' ? splitChildren(devices, device) : layout === 'light-group' ? [...new Set(device.groupMembers ?? [])].flatMap(did => {
      const member = devices.find(item => item.did === did);
      return member ? [member] : [];
    }) : [];
    const targets = children.filter(item => item.did !== context.did);
    const results: { child: Device; panel?: DevicePanel; error?: AppError }[] = [];
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, targets.length) }, async () => {
      while (next < targets.length) {
        if (epoch !== this.panelEpoch || !sameContext(context, this.context)) return;
        const index = next++; const child = targets[index];
        try { results[index] = { child, panel: await this.transport.devicePanel({ ...context, did: child.did }) }; }
        catch (error) {
          const appError = normalizeError(error); results[index] = { child, error: appError };
          if (isSessionError(appError) && epoch === this.panelEpoch && sameContext(context, this.context)) { this.handleSessionError(appError); return; }
        }
      }
    }));
    if (epoch !== this.panelEpoch || !sameContext(context, this.context)) return;
    for (const result of results) {
      if (result.error && isSessionError(result.error)) { this.handleSessionError(result.error); return; }
      if (result.panel?.did === result.child.did) { this.acceptPanel(result.panel,readVersion); this.linkedErrors.delete(result.child.did); }
      else { this.linkedPanels.delete(result.child.did); this.linkedErrors.set(result.child.did, result.error?.message ?? '返回的设备标识不匹配。'); }
    }
    if (!this.editing()) this.render();
  }



  
  
  

  private irRemote:IrRemoteState;
  private renderDrawer(previous?:HTMLElement|null): HTMLElement {
    const washer=this.currentDevice();
    const dedicated=washer?dedicatedPage(washer.model):undefined;
    if(this.doorbell.view!=='cloud'||!isCloudDoorbell(washer?.model??''))this.doorbellPlayer?.dispose();
    if(this.purifierGuide&&(washer?.model!=='xiaomi.waterpuri.lx32'||this.purifierView.page!=='guide')){this.purifierGuide.dispose();this.purifierGuide=undefined;}
    const artwork=()=>washer?this.deviceArtwork(washer):element('span','device-artwork',icon('device'));
    const panel=washer?matchingPanel(washer,this.panel):undefined;
    const appliance=washer&&applianceDetailCategory(washer,panel);
    const environment=washer&&environmentCategory(washer,panel);
    if(washer&&(unavailableApplianceDetail(appliance,washer.model)||bluetoothOnlyDetail(washer)))
      return this.withUiResourceMetadata(deviceUnavailablePage(washer,()=>this.closePanel()));
    if(washer&&!this.deviceOpening.waiting&&routerPageEligible(washer,panel))
      return this.withUiResourceMetadata(routerPage({device:washer,state:this.router,panel:this.panelIsCached||this.panelError?undefined:panel,artwork,back:()=>this.closePanel()}));
    if(washer&&panel&&panel.did===washer.did&&panel.model===washer.model&&
      !this.panelLoading&&!this.deviceOpening.waiting&&!this.panelError&&
      (panel.unsupportedReason||!panel.services.some(s=>s.name!=='device-information'&&(s.properties.length||s.actions.length||s.events?.length)))&&
      !dedicated&&!cameraPageEligible(washer)&&!isIrRemote(washer.model)&&washer.model!==vacuumModel&&!speakerMetadataSupported(washer.model))
      return this.withUiResourceMetadata(deviceUnavailablePage(washer,()=>this.closePanel()));
    const sensor=washer&&sensorDetailCategory(washer,this.panel);
    if(washer&&sensor==='temperature-humidity-sensor'&&!this.deviceOpening.waiting){
      const back=button('','page-icon-button',()=>this.closePanel(),'back');
      back.setAttribute('aria-label','返回家庭');
      const page=element('section','device-page page-temperature-humidity-sensor');
      page.dataset.presentationTemplate=sensor;page.dataset.visualAdapter=sensor;
      const content=sharedDeviceViews.renderTemperatureHumidityPage.call(this.presenterHost(),washer);
      page.append(element('header','device-page-header',back,element('div','device-page-title',element('h2','',washer.name))),
        element('div','device-page-scroll',content));
      return this.withUiResourceMetadata(element('div','device-stage',page));
    }
    if(washer&&sensor&&!this.deviceOpening.waiting)
      return this.withUiResourceMetadata(sharedDeviceViews.renderStatusReadingsPage.call(this.presenterHost(),washer,'sensor-readings',
        sensorDetailReadings(sensor,this.panel),()=>this.closePanel()));
    const security=washer&&securityCategory(washer);
    if(washer&&security&&!this.deviceOpening.waiting){
      const panel=washer.online&&!this.panelIsCached&&this.panel?.did===washer.did&&this.panel.model===washer.model&&!this.panel.unsupportedReason?this.panel:undefined;
      const readings=securityReadings(security,panel).map(({metric,label,value,property})=>({
        metric,label,property,unit:metric==='battery'?'%':undefined,
        displayValue:property?.value!=null?String(property.value):value,
      }));
      return this.withUiResourceMetadata(sharedDeviceViews.renderStatusReadingsPage.call(this.presenterHost(),washer,'security-readings',readings,()=>this.closePanel()));
    }
    if(washer&&batteryOnlyCleaner(washer)&&!this.deviceOpening.waiting){
      const property=this.panel?.did===washer.did&&this.panel.model===washer.model?cleanerBattery(this.panel):undefined;
      const value=washer.online&&!this.panelIsCached?currentCleanerBattery(property):undefined;
      const readings=property?[{metric:'battery',property:value===undefined?undefined:property,label:'当前电量',
        unit:'%',displayValue:value===undefined?undefined:String(value)}]:[];
      return this.withUiResourceMetadata(sharedDeviceViews.renderStatusReadingsPage.call(this.presenterHost(),washer,'cleaner-battery',readings,()=>this.closePanel(),
        property?undefined:this.panelError?.message));
    }
    const remoteExtrasOpen=previous?.querySelector<HTMLDetailsElement>('.ir-extra-keys')?.open;
    if(washer&&isIrRemote(washer.model)&&!this.deviceOpening.waiting)return irRemotePage({device:washer,state:this.irRemote,back:()=>this.closePanel(),extrasOpen:remoteExtrasOpen});
    if(washer&&!this.deviceOpening.waiting){
      if(washer.model===vacuumModel)return vacuumPage({device:washer,state:this.vacuum,back:()=>this.closePanel(),previous,mapSupported:true});
      if(this.panel&&vacuumPageEligible(washer,this.panel))return vacuumPage({device:washer,state:this.specVacuum,back:()=>this.closePanel(),previous,
        mapSupported:specVacuumMapEligible(this.panel),error:this.panelError?.message,retry:()=>void this.openPanel(washer)});
    }
    if(washer&&this.context&&isCloudDoorbell(washer.model)&&!this.deviceOpening.waiting&&this.doorbell.view==='cloud'&&this.doorbell.selectedEvent)return this.doorbellPlayer?this.withUiResourceMetadata(this.doorbellPlayer.update({...this.context},washer,this.doorbell.date,this.doorbell.selectedEvent,this.doorbell.report?.events,id=>this.doorbell.thumbnail(id),id=>this.doorbell.play(id))):this.loadMediaDrawer('doorbell',washer);
    if(washer&&this.context&&isCloudDoorbell(washer.model)&&!this.deviceOpening.waiting&&this.doorbell.view==='events')return this.withUiResourceMetadata(doorbellPage({device:washer,state:this.doorbell,battery:doorbellBattery(this.panel),back:()=>this.closePanel(),live:()=>{this.doorbell.view='live';this.render(true);}}));
    if(washer&&this.context&&cameraPageEligible(washer)&&!this.deviceOpening.waiting){
      if(!this.cameraPlayer)return this.loadMediaDrawer('camera',washer);
      return this.withUiResourceMetadata(this.cameraPlayer.update({...this.context},washer,{panel:this.panel,loading:this.panelLoading&&!presentationReady(washer,this.panel),cached:this.panelIsCached,busy:this.controlBusy,error:this.panelNotice?.tone==='error'?this.panelNotice.title:this.panelError?.message}));
    }
    const pinnedLayout=this.presentationRoute.choose(washer,this.panel);
    if(this.presentationRoute.changed){
      const stage=element('div','device-stage'),page=element('section',`device-page page-${dedicated??pinnedLayout}`);
      page.dataset.presentationTemplate=dedicated??pinnedLayout;
      page.append(element('header','device-page-header',button('','page-icon-button',()=>this.closePanel(),'back'),element('div','device-page-title',element('h2','',washer?.name??'设备'))),element('div','device-page-scroll',notice({tone:'warning',title:'设备能力描述已更新',message:'请返回后重新打开设备，以加载新的控制绑定。'})));
      stage.append(page);return this.withUiResourceMetadata(stage);
    }
    if(washer&&environment&&pinnedLayout==='generic'&&!this.deviceOpening.waiting&&!this.panelLoading&&!this.panelError)
      return this.withUiResourceMetadata(deviceUnavailablePage(washer,()=>this.closePanel()));
    if(washer&&this.context&&!this.deviceOpening.waiting){
      const back=()=>this.closePanel();
      if(washer.model===dispenserModel&&this.dispenserView.page==='home')
        return this.withUiResourceMetadata(dispenserTemperaturePage(washer,this.panelIsCached||this.panelError?undefined:panel,back));
      if(panel&&audioDetailEligible(washer,panel)){
        const context={...this.context},epoch=this.panelEpoch;
        const current=()=>epoch===this.panelEpoch&&sameContext(context,this.context)&&!this.presentationRoute.changed;
        return this.withUiResourceMetadata(speakerPage({device:washer,panel,state:this.speaker,back,artwork,
          busy:this.controlBusy,cached:this.panelIsCached,
          write:(property,value)=>{if(current())void this.setBoundProperty(property,value,washer.did);},
          error:error=>{if(current())this.handleSessionError(normalizeError(error));},
          interactionEnded:()=>{if(current())this.render(true);},
          play:track=>{if(current())void this.submitDirectAction(context,epoch,track);},
          pending:track=>this.directActions.has(this.directActionKey(context,epoch,track)),
          setPlayback:(property,value)=>{
            if(!current()||this.panelIsCached||!washer.online||washer.sharedReadOnly)return;
            const key=this.operationKey(washer.did,property.siid,property.piid);
            const confirmed=this.confirmedPanels.get(washer.did)?.services.find(s=>s.siid===property.siid)?.properties.find(p=>p.piid===property.piid);
            if(!isReadableValue(confirmed))return;
            this.propertyContexts.set(key,{context,homeEpoch:this.homeEpoch,playbackEpoch:epoch});
            this.propertyOps.write(key,value,confirmed.value);
          },
        }));
      }
      if(simpleLivingDetail(appliance)&&panel)
        return this.withUiResourceMetadata(livingDetailPage({device:washer,panel,category:appliance,back,
          artwork:()=>this.deviceArtwork(washer,'',3,true),control:node=>this.control(node,washer)}));
      // Every device page lives in an absolutely positioned stage overlay.
      // Returning the bare .device-page drops it into the home grid instead,
      // off-screen and behind the shell, which looks like "nothing opened".
      if(appliance==='scale')
        return this.withUiResourceMetadata(element('div','device-stage',
          scalePage(washer,this.scaleHistory,()=>this.deviceArtwork(washer,'',3,true),back,
            this.accountProfile&&this.session?.userId?{id:this.session.userId,profile:this.accountProfile}:undefined,
            this.healthData)));
      if(appliance==='toothbrush')
        return this.withUiResourceMetadata(toothbrushPage({device:washer,panel,
          back,artwork:()=>this.deviceArtwork(washer,'',3,true)}));
      if(appliance==='curtain'&&panel){
        const content=this.renderCurtainPage(washer);
        if(!content.querySelector('.native-card'))return this.withUiResourceMetadata(deviceUnavailablePage(washer,back));
        const goBack=button('','page-icon-button',back,'back');goBack.setAttribute('aria-label','返回家庭');
        const page=element('section','device-page page-curtain',
          element('header','device-page-header',goBack,element('div','device-page-title',element('h2','',washer.name))),
          element('div','device-page-scroll',content));
        page.dataset.presentationTemplate='curtain';
        return this.withUiResourceMetadata(element('div','device-stage',page));
      }
      const kitchenProps={device:washer,panel,back,artwork:()=>this.deviceArtwork(washer,'',3,true),control:(node:ControlNode)=>this.control(node,washer)};
      if(appliance==='kettle'||appliance==='health-pot'||appliance==='teabar'||appliance==='water-dispenser'&&washer.model!==dispenserModel)
        return this.withUiResourceMetadata(waterHeatingPage({...kitchenProps,category:appliance}));
      if(appliance==='hood'||appliance==='integrated-stove')return this.withUiResourceMetadata(hoodPage(kitchenProps,appliance));
      if(appliance==='dishwasher'||appliance==='sterilizer'){
        const context={...this.context},epoch=this.panelEpoch;
        const current=()=>epoch===this.panelEpoch&&sameContext(context,this.context)&&!this.presentationRoute.changed;
        return this.withUiResourceMetadata(kitchenCyclePage({...kitchenProps,cached:this.panelIsCached||!!this.panelError,
          view:this.kitchenCycleView,readAt:this.panelIsCached||this.panelError?undefined:this.kitchenCycleReadAt,
          open:view=>{
            if(!current())return;
            const from=this.kitchenCycleView;this.kitchenCycleView=view;this.render();
            if(from==='runtime'&&!view)this.root.querySelector<HTMLElement>('[data-focus-key=washer-runtime-entry]')?.focus({preventScroll:true});
          },
          write:(property,value)=>{
            if(!current()||this.panelIsCached||this.panelError)return;
            const live=kitchenCycleBindings(washer,this.panel,appliance);
            if(live.canSelect&&live.mode?.siid===property.siid&&live.mode.piid===property.piid&&live.choices.some(choice=>choice.value===value))
              void this.setBoundProperty(live.mode,value,washer.did);
          }},appliance));
      }
      if(appliance==='ceiling-fan'&&washer.model!==ceilingFanModel)return this.withUiResourceMetadata(standardCeilingFanPage(kitchenProps));
      if(appliance==='water-softener')return this.withUiResourceMetadata(purifierPage({...kitchenProps,softener:true}));
      if(appliance==='cooker'||appliance==='pressure-cooker'||fryerStyleCategory(appliance)&&washer.model!==fryerModel){
        const context={...this.context},epoch=this.panelEpoch;
        const current=()=>epoch===this.panelEpoch&&sameContext(context,this.context)&&!this.presentationRoute.changed;
        if(washer.online&&panel&&!this.panelIsCached&&cookingPanel(panel)?.modes.length){
          this.cooking.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));
          this.cooking.seed(panelReadback(panel));
        }else this.cooking.close();
        const display=panel&&this.cooking.actual?panelDisplay(this.cooking.actual,panel):this.cooking.actual??panel;
        return this.withUiResourceMetadata(cookingPage({device:washer,panel:display,category:appliance,view:this.cookingView,
          busy:this.panelIsCached||this.cooking.pending||!!this.cooking.error,
          actionBusy:panel?.services.some(service=>service.properties.some(property=>!!property.pending)),
          animationOwner:this.cooking,back,editor:this.cookingEditor,changed:()=>{if(current())this.render(true);},
          write:(property,value)=>{
            if(!current()||this.panelIsCached||this.cooking.pending||this.cooking.error)return;
            const live=cookingPanel(this.cooking.actual??this.panel);
            const field=[live?.target,live?.duration,live?.warm,live?.modeSetting].find(item=>item?.siid===property.siid&&item.piid===property.piid);
            if(live?.phase==='ready'&&field)void this.setBoundProperty(field,value,washer.did);
          },
          select:view=>{if(current()){this.cookingView=view;this.cookingEditor={};this.render();}},
          execute:command=>{
            if(!current()||this.panelIsCached||!washer.online||washer.sharedReadOnly||this.cooking.pending||this.cooking.error)return;
            void this.cooking.change(command);
          },
        }));
      }
      if(appliance==='card-switch'){
        const power=cardSwitchPower(panel);
        if(!power)return this.withUiResourceMetadata(deviceUnavailablePage(washer,back));
        const buttonBack=button('','page-icon-button',back,'back');buttonBack.setAttribute('aria-label','返回家庭');
        const control=this.control({name:'Power',props:{property:power,label:'开关',openLabel:'开启',closeLabel:'关闭'}},washer);
        const page=element('section','device-page page-card-switch',
          element('header','device-page-header',buttonBack,element('div','device-page-title',element('h2','',washer.name))),
          element('div','device-page-scroll device-controls-region',
            element('div','category-product',this.deviceArtwork(washer,'',3,true),element('h1','',washer.name)),
            element('div','device-card-stack',control)));
        page.dataset.presentationTemplate='card-switch';
        return this.withUiResourceMetadata(element('div','device-stage',page));
      }
      if(appliance==='water-purifier'&&this.purifierView.page==='home'){
        const context=this.context;
        return this.withUiResourceMetadata(purifierPage({device:washer,panel,back,waterUsage:context?()=>api.purifierWaterUsage({...context}).catch(()=>null):undefined}));
      }
      if(appliance==='fridge'&&(!panel||!fridgeProfile(panel))){
        const context={...this.context},epoch=this.panelEpoch;
        const current=()=>epoch===this.panelEpoch&&sameContext(context,this.context)&&!this.presentationRoute.changed;
        return this.withUiResourceMetadata(standardFridgePage(washer,panel,{
          device:washer,busy:this.panelIsCached,
          write:(property,value)=>{if(current())void this.setBoundProperty(property,value,washer.did);},
          error:error=>{if(current()){this.panelNotice={tone:'error',title:normalizeError(error).message};this.render(true);}},
          interactionEnded:()=>{if(current())this.render(true);},
        },back));
      }
    }
    const lightType=panel?.specType??washer?.specType;
    if(washer&&panel&&!this.panelLoading&&!this.deviceOpening.waiting&&pinnedLayout==='generic'&&
      lightingCategory(lightType)&&capabilityCategory(lightType)!=='ceiling-fan')
      return this.withUiResourceMetadata(deviceUnavailablePage(washer,()=>this.closePanel()));
    if(washer&&this.panel&&this.context&&!this.deviceOpening.waiting&&televisionPageEligible(washer,this.panel)){
      const context={...this.context},epoch=this.panelEpoch,current=()=>epoch===this.panelEpoch&&sameContext(context,this.context);
      const press=(command:TelevisionCommand)=>{
        if(!current()||this.presentationRoute.changed)return;
        if(command.kind==='action')void this.submitDirectAction(context,epoch,command);
        else void this.setBoundProperty(command.property,command.value,washer.did);
      };
      return this.withUiResourceMetadata(televisionPage({device:washer,panel:this.panel,busy:this.controlBusy,cached:this.panelIsCached,
        back:()=>this.closePanel(),press:(_role,command)=>press(command),pressExtra:press,extrasOpen:remoteExtrasOpen,
        pending:command=>this.directActions.has(this.directActionKey(context,epoch,command))}));
    }
    const hasGenericDescriptor=!dedicated&&!this.panelLoading&&!this.panelError&&!!this.panel?.specType&&!this.panel.unsupportedReason
      &&this.panel.did===washer?.did&&this.panel.model===washer?.model;
    const dataReady=presentationReady(washer,this.panel)||hasGenericDescriptor||pinnedLayout==='light'||pinnedLayout==='light-group';
    if(dataReady)this.deviceDataPresented=true;
    if(this.deviceOpening.waiting||!this.deviceDataPresented){
      const stage=element('div','device-stage'),page=element('section',`device-page page-${dedicated??pinnedLayout} device-page-loading`),body=element('div','device-page-scroll');
      page.dataset.presentationVersion=String(PRESENTATION_VERSION);page.dataset.presentationTemplate=dedicated??pinnedLayout;
      page.append(element('header','device-page-header',button('','page-icon-button',()=>this.closePanel(),'back'),element('div','device-page-title',element('h2','',washer?.name??'设备'))),body);
      const pending=this.panelLoading||(washer?.model==='midjd8.washer.42'&&this.washerLoading);
      if(!pending&&!this.deviceOpening.waiting)body.append(notice({tone:'warning',title:!washer?.online?'设备离线':this.panelError?.message??this.panel?.unsupportedReason??this.router.error?.message??'暂未取得设备状态',message:!washer?.online?'设备恢复在线后会自动更新。':'本次读取未返回可用状态，恢复后将自动显示。'}));
      else body.append(deviceLoading(washer?this.deviceArtwork(washer):element('span','device-artwork',icon('device')),washer?.name??'设备'));
      page.querySelector('button')?.setAttribute('aria-label','返回家庭');stage.append(page);return this.withUiResourceMetadata(stage);
    }
    if(washer?.model===bathHeaterModel&&this.panel)return this.withUiResourceMetadata(bathHeaterPage({device:washer,state:this.bathHeater,back:()=>this.closePanel()}));
    const bathroom=bathroomCategory(washer,this.panel);
    if(bathroom&&washer&&this.panel&&this.context){
      const panel=this.panel,context={...this.context},epoch=this.panelEpoch;
      const current=()=>epoch===this.panelEpoch&&sameContext(context,this.context);
      const back=()=>this.closePanel();
      const props={
        device:washer,panel,back,disabled:this.panelIsCached||!washer.online||!!washer.sharedReadOnly,
        control:(node:ControlNode)=>this.control(node,washer),
        execute:(command:BathroomCommand)=>{
          if(!current())return;
          if('property' in command)void this.setBoundProperty(command.property,command.value,washer.did);
          else void this.submitDirectAction(context,epoch,command);
        },
        actionPending:(command:BathroomCommand)=>'action' in command&&
          this.directActions.has(this.directActionKey(context,epoch,command)),
      };
      if(bathroom==='toilet')return this.withUiResourceMetadata(toiletPage({...props,setting:this.toiletSetting,select:setting=>{
        if(current()){this.toiletSetting=setting;this.render(true);}
      }}));
      if(bathroom==='bath-heater')return this.withUiResourceMetadata(standardBathHeaterPage(props));
      if(bathroom==='water-heater'||bathroom==='boiler'||bathroom==='towel-rack')return this.withUiResourceMetadata(bathroomHeatingPage({
        ...props,category:bathroom,artwork:()=>this.deviceArtwork(washer,'',3,true),
      }));
      const temperature=bathroomTemperature(panel,bathroom==='shower'?'shower.water-temperature':'water-faucet.temperature');
      const battery=bathroomBattery(panel);
      const unit=temperature?.unit==='kelvin'?'K':temperature?.unit==='fahrenheit'?'℉':'℃';
      const readings=[
        ...(temperature?[{metric:'temperature',label:'当前温度',property:temperature,unit}]:[]),
        ...(battery?[{metric:'battery',label:'当前电量',property:battery,unit:'%'}]:[]),
      ];
      return this.withUiResourceMetadata(sharedDeviceViews.renderStatusReadingsPage.call(this.presenterHost(),washer,bathroom,readings,back));
    }
    if(washer?.model===fryerModel&&this.panel)return this.withUiResourceMetadata(fryerPage({device:washer,state:this.fryer,view:this.fryerView,changed:()=>this.render(true),back:()=>this.closePanel()}));
    if(washer?.model===ceilingFanModel&&this.panel&&pinnedLayout!=='light')return this.withUiResourceMetadata(ceilingFanPage({device:washer,state:this.ceilingFan,back:()=>this.closePanel()}));
    if(washer?.model===dispenserModel&&this.panel&&dispenserProfile(this.panel)){
      const context={...this.context!},epoch=this.panelEpoch,current=()=>epoch===this.panelEpoch&&sameContext(context,this.context);this.dispenserCommands.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));
      this.dispenserSterilization.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));
      this.dispenserSelfCheck.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));
      if(this.dispenserView.page==='selfcheck'||this.dispenserView.page==='selfcheck-history'||this.dispenserView.page==='selfcheck-report'){return this.withUiResourceMetadata(dispenserSelfCheckPage({device:washer,panel:this.panel,commands:this.dispenserSelfCheck,view:this.dispenserView.page,cached:this.panelIsCached,busy:this.controlBusy||this.dispenserCommands.pending||this.dispenserSterilization.pending,artwork,back:()=>{if(current()){this.dispenserSelfCheck.confirming=false;if(this.dispenserView.page==='selfcheck')this.dispenserSelfCheck.checked=false;this.dispenserView={page:this.dispenserView.page==='selfcheck'||this.dispenserView.page==='selfcheck-report'&&this.dispenserSelfCheck.selected?.time===0?'settings':this.dispenserView.page==='selfcheck-history'?'selfcheck':'selfcheck-history'};this.dispenserSelfCheck.selected=undefined;this.render(true);this.schedulePanelRefresh();}},changed:()=>{if(current())this.render(true);},history:()=>{if(current()){this.dispenserView={page:'selfcheck-history'};this.render(true);void this.dispenserSelfCheck.loadHistory(context);}},report:()=>{if(current()){this.dispenserView={page:'selfcheck-report'};this.render(true);}},run:(operation,expected)=>{if(current())void this.dispenserSelfCheck.run(context,operation,expected).finally(()=>{if(current())this.schedulePanelRefresh();});}}));}
      this.dispenserReminders.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));
      if(this.dispenserView.page==='reminders')return this.withUiResourceMetadata(dispenserRemindersPage({state:this.dispenserReminders,view:this.dispenserReminderView,busy:this.controlBusy||this.dispenserSterilization.pending,artwork,back:()=>{if(current()){this.dispenserReminderView={page:'settings'};this.dispenserView={page:'settings'};this.render(true);}},changed:()=>{if(current())this.render(true);},navigate:view=>{if(current()){this.dispenserReminderView=view;this.render(true);}},save:(update,revision)=>current()?this.dispenserReminders.save(context,update,revision):Promise.resolve(false),read:()=>{if(current())void this.dispenserReminders.read(context).then(()=>{if(current()&&!this.dispenserReminders.error&&this.dispenserReminderView.page==='edit'){this.dispenserReminderView={page:'list'};this.render(true);}});}}));
      if(this.dispenserView.page==='sterilization'){
        const run=(operation:'start'|'stop')=>{if(!current()||!this.panel)return;const status=sterilizationState(this.panel).status;if(status===null)return;void this.dispenserSterilization.run(context,{operation,expectedStatus:status}).finally(()=>{if(current())this.schedulePanelRefresh();});};
        return this.withUiResourceMetadata(dispenserSterilizationPage({device:washer,panel:this.panel,commands:this.dispenserSterilization,cached:this.panelIsCached,busy:this.controlBusy||this.dispenserCommands.pending,artwork,back:()=>{if(current()){this.dispenserSterilization.confirming=false;this.dispenserView={page:'settings'};this.render(true);this.schedulePanelRefresh();}},changed:()=>{if(current())this.render(true);},start:()=>run('start'),stop:()=>run('stop'),refresh:()=>{if(current())void this.dispenserSterilization.refresh(context).finally(()=>{if(current())this.schedulePanelRefresh();});},error:this.panelError?.message}));
      }
      if(this.dispenserView.page==='compatibility'){
        const panel={...this.panel,services:this.panel.services.filter(s=>s.name!=='no-disturb').map(s=>({...s,actions:s.siid===2?s.actions.filter(a=>![2,3,4].includes(a.aiid)):s.siid===7?s.actions.filter(a=>![1,2].includes(a.aiid)):s.actions,properties:s.properties.map(p=>[[2,7],[2,6],[3,1],[4,1],[2,9],[2,10],[2,11],[2,12]].some(([siid,piid])=>p.siid===siid&&p.piid===piid)?{...p,access:p.access.filter(a=>a!=='write')}:p)}))};const document=compilePanelDocument({device:washer,panel,resources:this.uiResources,includeModelFallback:true});const stage=element('div','device-stage'),page=element('section','device-page page-generic');page.append(element('header','device-page-header',button('','page-icon-button',()=>{this.dispenserView={page:'settings'};this.render(true);},'back'),element('div','device-page-title',element('h2','','其他设备功能'))),element('div','device-page-scroll',this.renderGenericFunctions(washer,true,document)));stage.append(page);return this.withUiResourceMetadata(stage,document);
      }
      return this.withUiResourceMetadata(dispenserPage({device:washer,panel:this.panel,view:this.dispenserView,commands:this.dispenserCommands,cached:this.panelIsCached,busy:this.controlBusy||this.dispenserSterilization.pending||this.dispenserReminders.pending,artwork,back:()=>this.closePanel(),navigate:view=>{if(current()){this.dispenserView=view;this.render(true);if(view.page==='sterilization'||view.page==='selfcheck')void this.readProperties();if(view.page==='reminders'){this.dispenserReminderView={page:'settings'};void this.dispenserReminders.read(context);}}},changed:()=>{if(current())this.render(true);},change:change=>current()?this.dispenserCommands.change(context,change):Promise.resolve(false),refresh:()=>{if(current())void this.dispenserCommands.refresh(context);},compatibility:()=>{if(current()){this.dispenserView={page:'compatibility'};this.render(true);}},error:this.panelError?.message}));
    }
    if(washer?.model===fridgeModel&&this.panel&&fridgeProfile(this.panel)){
      const context={...this.context!},epoch=this.panelEpoch,current=()=>epoch===this.panelEpoch&&sameContext(context,this.context);
      this.fridgeCommands.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));
      return this.withUiResourceMetadata(fridgePage({
        device:washer,panel:this.panel,commands:this.fridgeCommands,cached:this.panelIsCached,busy:this.controlBusy,
        back:()=>this.closePanel(),changed:()=>{if(current())this.render(true);},error:this.panelError?.message,
        write:(field,value)=>{
          if(!current()||!this.panel)return;
          const expected=fridgeCurrent(this.panel,field);
          if(expected!==undefined)void this.fridgeCommands.change(context,{field,expected,value});
        },
      }));
    }
    if(washer?.model===airerModel&&this.panel&&airerProfile(this.panel)){
      const context={...this.context!},epoch=this.panelEpoch,current=()=>epoch===this.panelEpoch&&sameContext(context,this.context),home=()=>{if(current()){this.airerView={page:'home'};this.render(true);}};this.airerCommands.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));
      if(this.airerView.page==='compatibility'){const panel={...this.panel,services:this.panel.services.map(s=>({...s,actions:s.siid===4?s.actions.filter(a=>a.aiid>5):s.actions,properties:s.properties.map(p=>(p.siid===2&&[2,6].includes(p.piid)||p.siid===4&&([1,2,3,4,5,6,9].includes(p.piid)))?{...p,access:p.access.filter(a=>a!=='write')}:p)}))};const document=compilePanelDocument({device:washer,panel,resources:this.uiResources,includeModelFallback:true});const stage=element('div','device-stage'),page=element('section','device-page page-generic');page.append(element('header','device-page-header',button('','page-icon-button',home,'back'),element('div','device-page-title',element('h2','','其他设备功能'))),element('div','device-page-scroll',this.renderGenericFunctions(washer,true,document)));stage.append(page);return this.withUiResourceMetadata(stage,document);}
      return this.withUiResourceMetadata(airerPage({device:washer,panel:this.panel,view:this.airerView,commands:this.airerCommands,cached:this.panelIsCached,busy:this.controlBusy,artwork,back:()=>this.closePanel(),home,changed:()=>{if(current())this.render(true);},lift:intent=>{const status=airerStatus(this.panel!);if(current()&&status!==undefined)void this.airerCommands.lift(context,{intent,expectedStatus:status});},write:(p,v)=>{if(current())void this.setProperty(p,v);},night:()=>{const night=airerNight(this.panel!);if(current()&&night){this.airerView={page:'night',draft:{expected:{...night},target:{...night}}};this.render(true);}},save:()=>{const draft=this.airerView.draft;if(current()&&draft)void this.airerCommands.night(context,draft).then(saved=>{if(saved&&current())home();});},compatibility:()=>{if(current()){this.airerView={page:'compatibility'};this.render(true);}},refresh:()=>{if(current())void this.airerCommands.refresh(context).then(read=>{if(read&&current()&&this.airerView.page==='night'){const night=airerNight(this.panel!);if(night)this.airerView={page:'night',draft:{expected:{...night},target:{...night}}};this.render(true);}});},error:this.panelError?.message}));
    }
    if(washer&&this.panel&&this.context&&airerPageEligible(washer,this.panel)){
      const context={...this.context},epoch=this.panelEpoch,current=()=>epoch===this.panelEpoch&&sameContext(context,this.context);
      return this.withUiResourceMetadata(standardAirerPage({device:washer,panel:this.panel,commands:this.specAirerCommands,cached:this.panelIsCached,busy:this.controlBusy,
        artwork:()=>this.deviceArtwork(washer,'',3,true),back:()=>this.closePanel(),write:(p,v)=>{if(current())void this.setProperty(p,v);},changed:()=>{if(current())this.render(true);}}));
    }
    if(washer?.model==='xiaomi.waterpuri.lx32'&&this.panel?.purifier&&!this.panel.unsupportedReason){
      const context={...this.context!},epoch=this.panelEpoch,current=()=>epoch===this.panelEpoch&&sameContext(context,this.context);
      if(this.purifierView.page==='guide'){this.purifierGuide??=purifierGuidePage(()=>{if(current()){this.purifierView={page:'functions',filter:0};this.render(true);}},artwork);return this.withUiResourceMetadata(this.purifierGuide.node);}
      this.purifierCommands.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));
      this.purifierOptions.bind(context,JSON.stringify([this.session?.region,this.session?.userId]));
      if(this.purifierView.page==='functions'&&!this.purifierOptions.loading&&!this.purifierOptions.error&&!this.purifierOptions.pending&&!this.purifierOptions.blocked&&(!this.purifierOptions.report||this.purifierOptions.report.filterFlushingSupported===true&&typeof purifierSetting(this.panel,'flushing')?.value==='boolean'&&this.purifierOptions.report.flushing!==purifierSetting(this.panel,'flushing')?.value))queueMicrotask(()=>{if(current())void this.purifierOptions.read(context);});
      if(['functions','pipeline','water-mode'].includes(this.purifierView.page))return this.withUiResourceMetadata(purifierSettingsPage({device:washer,panel:this.panel,view:this.purifierView,cached:this.panelIsCached,busy:this.controlBusy||this.purifierOptions.pending,error:this.panelNotice?.title??this.panelError?.message,options:this.purifierOptions,push:enabled=>{if(current())void this.purifierOptions.save(context,enabled);},
        back:()=>{if(current()){if(this.purifierView.page==='functions'){this.purifierView=newPurifierView();this.render(true);}else{this.purifierView={page:'functions',filter:0};this.render(true);}}},
        open:page=>{if(current()){this.purifierView={page,filter:0};this.render(true);}},changed:()=>{if(current())this.render(true);},write:(p,value)=>{if(current())void this.setProperty(p,value);},refresh:()=>{if(current()){void this.readProperties(true);void this.purifierOptions.read(context);}}}));
      if(this.purifierView.page==='compatibility'){
        const panel={...this.panel,services:this.panel.services.filter(s=>s.name!=='no-disturb').map(s=>({...s,properties:s.properties.map(p=>p.siid===7&&p.piid===1||isPurifierSetting(p)?{...p,access:p.access.filter(a=>a!=='write')}:p)}))};
        const document=compilePanelDocument({device:washer,panel,resources:this.uiResources,includeModelFallback:true});
        const stage=element('div','device-stage'),page=element('section','device-page page-generic');
        const back=button('','page-icon-button',()=>{if(current()){this.purifierView={page:'functions',filter:0};this.render(true);}},'back');back.setAttribute('aria-label','返回设备设置');
        page.append(element('header','device-page-header',back,element('div','device-page-title',element('h2','','设备功能'))),element('div','device-page-scroll',this.renderGenericFunctions(washer,true,document)));stage.append(page);return this.withUiResourceMetadata(stage,document);
      }
      const waterContext=this.context;
      return this.withUiResourceMetadata(purifierPage({device:washer,panel:this.panel,back:()=>this.closePanel(),waterUsage:waterContext?()=>api.purifierWaterUsage({...waterContext}).catch(()=>null):undefined}));
    }
    if(washer&&this.panel&&this.context&&washerPageEligible(washer,this.panel)){
      const panel=this.panel,context={...this.context},epoch=this.panelEpoch;
      const drums=washerDrums(panel);
      if(drums.length&&!drums.some(d=>d.siid===this.washerDrum))this.washerDrum=drums[0].siid;
      const drum=drums.length?this.washerDrum:undefined,liveProgram=isDryerPanel(panel)||drum!==undefined;
      const current=()=>epoch===this.panelEpoch&&sameContext(context,this.context);
      const forDrum=(devicePanel:DevicePanel,siid:number|undefined)=>siid===undefined?devicePanel:{...devicePanel,washerRuntime:devicePanel.washerDrums?.find(d=>d.serviceId===siid)};
      const catalog=washerProgramCatalog(this.washerConfig,panel,drum),pinned=this.washerSelectedProgram;
      const programs=pinned&&this.washerView==='program'&&!catalog.some(program=>program.name===pinned.name)?[...catalog,pinned]:catalog;
      this.washerRuntimeCommands.bind(context,JSON.stringify([this.session?.region,this.session?.userId]),washer.model);
      const selectedPanel=forDrum(panel,drum);
      const runtime=washer.online&&!this.panelIsCached?this.washerRuntimeCommands.display(selectedPanel).washerRuntime:undefined;
      const runtimeReadAt=selectedPanel.washerRuntime?.state===runtime?.state?this.washerReadAt:undefined;
      const canOpenRuntime=!!runtime&&washerRuntimeHasDetail(runtime,!!washer.sharedReadOnly);
      const power=clothesDryerPower(panel);
      const modeOnly=appliance==='clothes-dryer'&&!panel.services.some(s=>s.name==='clothes-dryer'&&s.actions.some(a=>a.name==='start-drying'));
      const modeBinding=this.washerSelectedProgram?.published;
      const modeValue=this.washerSelectedProgram?.value;
      const adjustableMode=modeOnly&&modeBinding&&panel.services.find(s=>s.siid===modeBinding.siid&&s.name==='clothes-dryer')
        ?.properties.find(p=>p.name==='mode'&&p.piid===modeBinding.piid&&p.access.includes('write')&&
          isReadableValue(p)&&validChoices(p)&&p.valueList?.some(option=>option.value===modeValue));
      if(appliance==='clothes-dryer'&&!programs.length&&!power&&!runtime?.active&&!canOpenRuntime)
        return this.withUiResourceMetadata(deviceUnavailablePage(washer,()=>this.closePanel()));
      const powerControl=power?this.control({name:'Power',props:{...power,label:'电源',openLabel:'开启',closeLabel:'关闭'}},washer):undefined;
      const maySelect=()=>{
        const device=this.currentDevice();
        const latest=this.panel&&this.washerRuntimeCommands.display(forDrum(this.panel,drum)).washerRuntime;
        return current()&&!!device?.online&&!device.sharedReadOnly&&(drum===undefined||drum===this.washerDrum)&&!washerProgramsLocked(latest)&&!this.washerCommands.pending
          &&(drum===undefined||!!latest&&latest.state!=='unknown'&&!this.panelIsCached);
      };
      const enabledControl=(wanted:WasherRuntimeControl)=>{
        const device=this.currentDevice();
        if(!current()||!this.panel||this.panelIsCached||!device?.online||device.sharedReadOnly||this.controlBusy||this.washerCommands.pending)return;
        return this.washerRuntimeCommands.display(forDrum(this.panel,drum)).washerRuntime?.controls.find(control=>
          control.key!=='lock'&&control.enabled&&control.key===wanted.key&&control.siid===wanted.siid&&control.aiid===wanted.aiid&&control.piid===wanted.piid&&control.value===wanted.value);
      };
      if(drum===undefined&&this.washerView==='runtime'&&runtime?.stage==='blowing and shaking'&&!runtime.cleaning)this.washerView='home';
      if(this.washerView==='runtime'){
        if(runtime?.active||this.washerRuntimeCommands.projecting){clearTimeout(this.washerRuntimeExitTimer);this.washerRuntimeExitTimer=undefined;}
        else if(runtime&&['off','idle'].includes(runtime.state)&&!this.washerRuntimeExitTimer){
          this.washerRuntimeExitTimer=setTimeout(()=>{this.washerRuntimeExitTimer=undefined;if(current()&&this.washerView==='runtime')this.backFromWasherRuntime();},1000);
        }
        return this.withUiResourceMetadata(washerRuntimePage({device:washer,panel:runtime?selectedPanel:{...panel,washerRuntime:undefined},programs,drum:drums.find(d=>d.siid===drum)?.label,commands:this.washerRuntimeCommands,cached:this.panelIsCached||this.controlBusy||this.washerCommands.pending,readAt:runtimeReadAt,confirmation:this.washerRuntimeConfirmation,
          back:()=>{if(current())this.backFromWasherRuntime();},refresh:()=>{if(current())void this.washerRuntimeCommands.refresh(context);},
          choose:wanted=>{const control=enabledControl(wanted);if(!control)return;if(control.confirmation){this.washerRuntimeConfirmation=control;this.render(true);}else void this.washerRuntimeCommands.execute(context,control,drum!==undefined);},
          cancel:()=>{if(current()){this.washerRuntimeConfirmation=undefined;this.render(true);}},
          submit:()=>{if(!current())return;const wanted=this.washerRuntimeConfirmation;this.washerRuntimeConfirmation=undefined;const control=wanted&&enabledControl(wanted);if(control)void this.washerRuntimeCommands.execute(context,control,drum!==undefined);else this.render(true);}}));
      }
      return this.withUiResourceMetadata(washerPage({device:washer,panel,report:this.washerConfig,programs,draft:this.washerDraft,view:this.washerView,loading:this.washerLoading,commands:this.washerCommands,reservationOpen:this.washerReservationOpen,artwork,runtime:runtime??undefined,runtimeReadAt,
        powerControl,modeOnly,modeSetting:adjustableMode&&modeValue!==undefined?{
          selected:adjustableMode.value===modeValue,
          disabled:this.panelIsCached,
          apply:()=>{if(maySelect()&&!this.panelIsCached)void this.setBoundProperty(adjustableMode,modeValue,washer.did);},
        }:undefined,
        drums:drums.length?drums.map(d=>{
          const snapshot=washer.online&&!this.panelIsCached?this.washerRuntimeCommands.display(forDrum(panel,d.siid)).washerRuntime:undefined;
          const status=snapshot?.active?washerHomeStatus(snapshot):snapshot?.state==='off'?'关机':snapshot?.state==='idle'?'待机':snapshot?.state==='fault'?'故障':undefined;
          return {...d,status,selected:d.siid===drum,select:()=>{if(current()&&d.siid!==drum){this.washerDrum=d.siid;this.washerCommands.reset();this.render(true);}}};
        }):undefined,
        openRuntime:canOpenRuntime?()=>{if(current()){this.washerView='runtime';this.render(true);}}:undefined,
        back:()=>this.closePanel(),home:()=>{if(current())this.backFromWasherFunctions();},
        more:()=>{if(maySelect()&&programs.length>6){this.washerView='more';this.render(true);}},
        select:program=>{
          if(!maySelect())return;
          this.washerProgramBack=this.washerView==='more'?'more':'home';this.washerCommands.reset();
          this.washerSelectedProgram=program;
          this.washerDraft=newWasherDraft(this.washerConfig,program,panel);this.washerView='program';
          if(!modeOnly&&(!program.published||liveProgram))this.washerCommands.edit(context,this.washerDraft);
          this.render(true);
        },
        change:draft=>{
          if(modeOnly||!maySelect()||!this.washerDraft||!this.panel||this.washerCommands.locked)return;
          const program=programs.find(p=>p.name===draft.program);if(!program)return;
          const changed=Object.keys(draft.values).find(key=>draft.values[key]!==this.washerDraft!.values[key]);
          this.washerDraft=changed?changeWasherDraft(this.washerConfig,program,this.panel,this.washerDraft,changed,draft.values[changed]):{...this.washerDraft,selector:draft.selector};
          if(changed&&(!program.published||liveProgram))this.washerCommands.edit(context,this.washerDraft);
          this.render(true);
        },refresh:()=>{if(!current())return;if(this.washerDraft&&(!this.washerSelectedProgram?.published||liveProgram))void this.washerCommands.refresh(context,this.washerDraft);else void this.loadWasherConfig(context,epoch);},
        order:()=>{if(maySelect()&&this.washerDraft&&this.washerSelectedProgram?.isOrder&&this.washerCommands.canStart){this.washerReservationOpen=true;this.render(true);}},
        reserve:at=>{if(maySelect()&&this.washerReservationOpen&&this.washerDraft&&this.washerSelectedProgram?.isOrder&&this.washerCommands.canStart){this.washerReservationOpen=false;void this.washerCommands.start(context,this.washerDraft,at);}},
        cancelOrder:()=>{if(current())this.closeWasherOrder();},
        start:()=>{if(maySelect()&&this.washerDraft)void this.washerCommands.start(context,this.washerDraft);},confirm:()=>{if(current()&&this.washerDraft)void this.washerCommands.confirm(context,this.washerDraft);}}));
    }
    const device = this.currentDevice();
    const layout = this.presentationRoute.choose(device, this.panel);
    const document = this.panel && device ? compilePanelDocument({ device, panel: this.panel, resources: this.uiResources, includeModelFallback: layout === 'generic' }) : undefined;
    const stage = element('div', 'device-stage');
    const page = element('section', `device-page page-${layout}`);
    page.dataset.presentationVersion=String(PRESENTATION_VERSION);page.dataset.presentationTemplate=layout;
    const initialLoading=this.panelLoading&&!this.panel;
    page.classList.toggle('device-page-loading',initialLoading);
    page.dataset.pendingOperations=String(this.propertyOps.pendingCount);
    page.dataset.uncertainOperations=String(this.propertyOps.uncertainCount);
    page.setAttribute('aria-busy',String(!!(this.panelLoading||this.controlBusy||this.propertyOps.pendingCount>0)));
    page.setAttribute('aria-label', `${device?.name ?? '设备'}控制`);
    const back = button('', 'page-icon-button', () => this.closePanel(), 'back'); back.setAttribute('aria-label','返回家庭');
    if(this.panelIsCached&&this.panel)page.setAttribute('aria-description',`上次状态${this.panelCachedAt?` · ${new Date(this.panelCachedAt*1000).toLocaleString()}`:''}${this.panelLoading?' · 更新中':''}`);
    const title = layout === 'outlet' ? '' : device?.name ?? '设备';
    page.append(element('header', 'device-page-header', back, element('div', 'device-page-title', element('h2', '', title), layout === 'light-group' ? element('p', '', device?.online ? '已连接' : '设备离线') : null)));
    const body = element('div', 'device-page-scroll');
    if (!device?.online) body.append(notice({ tone: 'warning', title: '设备离线', message: '设备恢复在线后可读取和控制。' }));
    if (this.panelError) body.append(notice({ tone: 'error', title: this.panelError.message }));
    if(this.panelNotice)page.setAttribute('aria-description',[page.getAttribute('aria-description'),this.panelNotice.title,this.panelNotice.message].filter(Boolean).join(' · '));
    if (initialLoading) body.append(deviceLoading(device?this.deviceArtwork(device):element('span','device-artwork',icon('device')),device?.name??'设备'));
    else if (this.panel && device) {
      if (this.panel.unsupportedReason) body.append(notice({ tone: 'warning', title: '此设备功能受限', message: this.panel.unsupportedReason }));
      const deviceContentStart=body.childElementCount;
      const adapter = simpleClimateCategory(layout)?
        (target:Device)=>sharedDeviceViews.renderSimpleClimatePage.call(this.presenterHost(),target,layout):this.deviceVisualAdapters[layout];
      if (adapter && document) {
        const content = adapter(device);
        if(content.dataset.lightTheme==='rgb')page.classList.add('page-yeelight-strip');
        if(content.dataset.lightTint)page.style.setProperty('--light-tint',content.dataset.lightTint);
        if(content.dataset.headerStatus){const title=page.querySelector('.device-page-title');title?.querySelector('p')?.remove();title?.append(element('p','device-header-status',content.dataset.headerStatus));}
        if(layout!=='light'&&layout!=='light-group'&&!environment){
          this.applyOfficialCustomItems(content, document, device);
          const omitted=new Set([...content.querySelectorAll<HTMLElement>('[data-siid][data-piid]')].map(n=>`${n.dataset.siid}.${n.dataset.piid}`));
          for(const node of content.querySelectorAll<HTMLElement>('[data-bound-properties]'))for(const key of node.dataset.boundProperties!.split(' '))if(key)omitted.add(key);
          for(const b of resolveDeviceCapabilities(this.panel).properties)if(b.kind==='reading')omitted.add(`${b.siid}.${b.piid}`);
          const extraContext=this.context?{...this.context}:undefined,extraEpoch=this.panelEpoch;
          const extraCurrent=()=>extraEpoch===this.panelEpoch&&sameContext(extraContext,this.context);
          const extras=renderCategoryPage({device,panel:this.panel,busy:this.controlBusy,cached:this.panelIsCached,omit:omitted,write:(p,v)=>{if(extraCurrent())void this.setBoundProperty(p,v,device.did);},error:e=>{if(extraCurrent()){this.panelError=normalizeError(e);this.render(true);}}});
          if(extras.querySelector('.device-control-unit'))content.append(extras);
        }
        body.append(content);
        page.dataset.visualAdapter = layout;
      } else if (hasCapabilityCategory(capabilityCategory(this.panel.specType))||resolveDeviceCapabilities(this.panel).privateFeatures.length>0) {
        const context=this.context?{...this.context}:undefined,epoch=this.panelEpoch;
        const current=()=>epoch===this.panelEpoch&&sameContext(context,this.context);
        const content=renderCategoryPage({device,panel:this.panel,busy:this.controlBusy,cached:this.panelIsCached,
          artwork:()=>this.deviceArtwork(device),
          write:(property,value)=>{if(current())void this.setBoundProperty(property,value,device.did);},
          error:error=>{if(current()){this.panelNotice={tone:'error',title:normalizeError(error).message};this.render();}},
          action:action=>{if(context&&current())void this.submitDirectAction(context,epoch,{action,inputs:[]});},
          interactionEnded:()=>{if(current())this.render(true);}});
        body.append(content.querySelector('[data-capability-role]')
          ?content:deviceUnavailableContent(device));
        page.dataset.visualAdapter='standard-capability';
        page.dataset.capabilityCategory=resolveDeviceCapabilities(this.panel).category??'unknown';
      } else if (document) body.append(this.renderGenericFunctions(device, true, document));
      // 家电类即使描述里一条可读属性都没有，也要给出页面与原因，不能留白。
      if(body.childElementCount===deviceContentStart) body.append(deviceUnavailableContent(device));
      page.dataset.layoutCompared=String(hasObservedDeviceLayout(device.model));
    }
    page.append(body);
    stage.append(page); return this.withUiResourceMetadata(stage, document);
  }

  private withUiResourceMetadata(stage: HTMLElement, document?: PanelDocument): HTMLElement {
    const page = stage.querySelector<HTMLElement>('.device-page');
    if (!page) return stage;
    page.dataset.panelRefreshing = String(this.panelLoading);
    page.dataset.deviceCategory=capabilityCategory(this.panel?.specType)??'';
    page.dataset.stateSource = this.panelIsCached ? (this.panelHasCachedState ? 'previous' : 'definition') : this.panel ? 'current' : 'definition';
    const readable = this.panel?.services.flatMap(service => service.properties).filter(property => property.access.includes('read')) ?? [];
    page.dataset.readableProperties = String(readable.length);
    page.dataset.successfulProperties = String(readable.filter(property => property.code === 0 && property.value !== undefined && property.value !== null).length);
    page.dataset.uiResourcesRoute = this.uiResources?.route.kind ?? 'unknown';
    page.dataset.uiResourcesSource = page.dataset.visualAdapter ? (document?.source === 'official-standard' ? 'local-adapter+official-standard' : 'local-adapter') : document?.source ?? 'local-adapter';
    page.dataset.uiResourcesCache = this.uiResources?.cacheState ?? 'missing';
    const diagnostics = [...new Set([...(this.uiResources?.diagnostics ?? []), ...(document?.diagnostics ?? []), this.uiResourcesError].filter((value): value is string => !!value))];
    page.dataset.uiDiagnostics = String(diagnostics.length);
    if (diagnostics.length) page.setAttribute('aria-description', [page.getAttribute('aria-description'), ...diagnostics].filter(Boolean).join(' · '));
    return deviceSurfaces(stage);
  }

  private renderUiDocument(document: PanelDocument, device: Device): HTMLElement {
    const context=this.context,epoch=this.panelEpoch,panel=this.panel!;
    return renderPanelDocument(document, {
      device, panel, busy:this.panelIsCached,
      write: (property, value) => { void this.setBoundProperty(property, value, device.did); },
      error: error => { this.panelNotice = { tone: 'error', title: normalizeError(error).message }; this.render(); },
      propertyEditor: (property, service, label) => this.renderPropertyEditor(property, service, device, label),
      action: (action, service) => {
        const label=dailyActionLabel(miotCategory(panel.specType),service,action);
        if(!label||!context||!desktopActionShortcut(service,action))return;
        const control=button(label,'button daily-action-button',()=>void this.submitDirectAction(context,epoch,{action,inputs:[]}),
          action.name==='turn-off'?'power':action.name.includes('pause')?'pause':undefined);
        control.disabled=!device.online||!!device.sharedReadOnly||this.panelIsCached||this.controlBusy;
        return element('div','daily-action-row',control);
      },
    });
  }

  private applyOfficialCustomItems(content: HTMLElement, document: PanelDocument, device: Device): void {
    const additions: ComponentNode[] = [];
    const siblingOrders = new Map<HTMLElement, HTMLElement[]>();
    for (const item of document.items) {
      if (!('binding' in item.props)) continue;
      const binding = item.props.binding;
      const matches = [...content.querySelectorAll<HTMLElement>('[data-control]')].filter(control => control.dataset.siid === String(binding.siid) && control.dataset.piid === String(binding.piid) && (control.closest<HTMLElement>('[data-bound-device-id]')?.dataset.boundDeviceId ?? device.did) === device.did);
      if (!matches.length) {
        const key=`${binding.siid}.${binding.piid}`;
        const compound=[...content.querySelectorAll<HTMLElement>('[data-bound-properties]')].some(control=>control.dataset.boundProperties!.split(' ').includes(key)&&(control.closest<HTMLElement>('[data-bound-device-id]')?.dataset.boundDeviceId??device.did)===device.did);
        if(!compound)additions.push(item);
        continue;
      }
      if (matches.length !== 1 || matches[0].dataset.control !== item.name) {
        document.diagnostics.push(`${binding.siid}.${binding.piid} 保留已验证专属控件的复合操作语义，不重复生成控件。`); continue;
      }
      const control = matches[0], label = item.props.label;
      if (control.classList.contains('climate-socket-relay') || control.closest('.outlet-channel.is-climate-relay')) continue;
      // Reuse the compared visual node. Only its known title slot changes;
      // callbacks, dependency rules and surrounding cards remain the adapter's.
      const title = control.querySelector<HTMLElement>('.native-slider-heading strong,.air-temperature-heading strong,.air-choices-title,h3 strong,h3')
        ?? control.closest('.detail-power-card')?.querySelector<HTMLElement>('.detail-power-label')
        ?? (control.classList.contains('native-power') ? control.closest('.switch-key-row')?.querySelector<HTMLElement>('.switch-key-label strong') : null);
      if (title) title.textContent = label;
      const named = [control, ...control.querySelectorAll<HTMLElement>('[aria-label]')].filter(node => node.hasAttribute('aria-label'));
      for (const node of named) { const previous = node.getAttribute('aria-label')!; const colon = previous.indexOf('：'); node.setAttribute('aria-label', `${label}${colon < 0 ? '' : previous.slice(colon)}`); }
      control.dataset.uiConfigTitle = label;
      const wrapper = control.closest<HTMLElement>('.switch-key-row') ?? control.closest<HTMLElement>('.native-card') ?? control;
      const parent = wrapper.parentElement;
      if (parent && (parent === content || content.contains(parent))) {
        const ordered = siblingOrders.get(parent) ?? [];
        if (!ordered.includes(wrapper)) ordered.push(wrapper);
        siblingOrders.set(parent, ordered);
      }
    }
    // Official order takes precedence within one existing card/container.
    // Cross-container rearrangement would dismantle compared visual layouts,
    // so independent adapter sections retain their own category structure.
    for (const [parent, order] of siblingOrders) {
      if (order.length < 2) continue;
      const targets = [...parent.children].filter((node): node is HTMLElement => node instanceof HTMLElement && order.includes(node));
      const markers = targets.map(node => { const marker = window.document.createComment('ui-config-order'); node.replaceWith(marker); return marker; });
      markers.forEach((marker, index) => marker.replaceWith(order[index]));
    }
    if (siblingOrders.size > 1) document.diagnostics.push('官方自定义顺序在同一容器内生效；跨卡片保持已验证的品类布局。');
    if (additions.length) content.append(this.renderUiDocument({ ...document, items: additions }, device));
  }

  private renderGenericFunctions(device: Device, unverifiedLayout: boolean, document: PanelDocument): HTMLElement {
    if(!document.items.length)return deviceUnavailableContent(device);
    const view = element('div', 'generic-functions');
    view.dataset.referenceKind=unverifiedLayout?'capability':'observed';
    view.append(element('div', 'generic-heading', element('span', '', '设备功能')));
    const draftStatus = element('div', 'draft-status', element('span', '', '自动刷新已暂停，保留未提交输入。'), button('放弃编辑', 'button button-small button-quiet', () => { this.panelDrafts.clear(); this.render(); this.schedulePanelRefresh(); })); draftStatus.id = 'draft-status'; draftStatus.hidden = this.panelDrafts.size === 0; view.append(draftStatus);
    view.append(this.renderUiDocument(document, device));
    return view;
  }

  private renderSwitchPage(device: Device): HTMLElement {
    return sharedDeviceViews.renderSwitchPage.call(this.presenterHost(), device);
  }

  private presenterHost():sharedDeviceViews.DevicePresenterHost {
    const app=this;
    return {
      get panel(){return app.panel;},
      get context(){return app.context;},
      get panelEpoch(){return app.panelEpoch;},
      get controlBusy(){return app.controlBusy;},
      get panelIsCached(){return app.panelIsCached;},
      get snapshot(){return app.snapshot;},
      get linkedPanels(){return app.linkedPanels;},
      get linkedErrors(){return app.linkedErrors;},
      get sensorHistory(){return app.sensorHistory;},
      get historyLoading(){return app.historyLoading;},
      get historyError(){return app.historyError;},
      get energyData(){return app.energyData;},
      get energyLoading(){return app.energyLoading;},
      get energyError(){return app.energyError;},
      get panelNotice(){return app.panelNotice;},
      set panelNotice(value){app.panelNotice=value;},
      control:(...args)=>app.control(...args),
      deviceArtwork:(...args)=>app.deviceArtwork(...args),
      nativeSlider:(...args)=>app.nativeSlider(...args),
      nativeTemperatureControl:(...args)=>app.nativeTemperatureControl(...args),
      nativeClimateChoices:(...args)=>app.nativeClimateChoices(...args),
      lightTab:siid=>app.lightTabs.get(siid),
      selectLightTab:(siid,tab)=>{app.lightTabs.set(siid,tab);},
      render:(...args)=>app.render(...args),
      setBoundProperty:(...args)=>app.setBoundProperty(...args),
      setProperty:(...args)=>app.setProperty(...args),
    };
  }

  private renderLightPage(device: Device, group: boolean): HTMLElement {
    return sharedDeviceViews.renderLightPage.call(this.presenterHost(), device, group);
  }

  private nativeSlider(property: Property | undefined, label: string, unit: string, device: Device, disabledByPower = false, theme = '', valueProperty?: Property): HTMLElement {
    return this.control({ name: 'Slider', props: { property, label, unit, theme, valueProperty, disabledReason: disabledByPower ? '设备开启后可调节。' : undefined } }, device);
  }

  private renderCurtainPage(device: Device): HTMLElement {
    const context=this.context!,epoch=this.panelEpoch,motionKey=JSON.stringify(context);
    const currentContext=()=>epoch===this.panelEpoch&&sameContext(context,this.context)&&!this.presentationRoute.changed;
    const bindings=curtainBindings(this.panel,device.controlServiceId);
    const target=bindings?.target,position=bindings?.position,motor=bindings?.motor;
    const operationFor=(property:Property|undefined)=>property&&this.propertyOps.get(this.operationKey(device.did,property.siid,property.piid));
    const targetOp=operationFor(target),motorOp=operationFor(motor);
    const fromMotor=!!motorOp&&motorOp.revision>(targetOp?.revision??-1);
    const operation=fromMotor?motorOp:targetOp;
    const meaning=fromMotor&&motor?curtainMotorMeaning(motor,motorOp.target):undefined;
    const raw=curtainBindings(this.confirmedPanels.get(device.did)??this.panel,device.controlServiceId);
    const rawPosition=numericValue(raw?.position);
    const status=curtainStatus(raw?.status);
    const motion=this.curtainMotions.get(motionKey)??new CurtainMotion();
    this.curtainMotion=motion;this.curtainMotions.set(motionKey,motion);
    const requestedPosition=typeof targetOp?.target==='number'?targetOp.target:undefined;
    const delta=requestedPosition!==undefined&&rawPosition!==undefined?requestedPosition-rawPosition:0;
    const intent=fromMotor?meaning:requestedPosition===100||delta>0?'open':requestedPosition===0||delta<0?'close':undefined;
    const active=motion.selectCommand(device.online&&!device.sharedReadOnly&&!this.panelIsCached?{
      intent,position:rawPosition,status,explicitlyPaused:curtainExplicitlyPaused(raw?.status),
      revision:operation?.revision,pending:operation?.pending,outcome:operation?.outcome,
    }:undefined);
    const {view,backdrop}=curtainView({device,panel:this.panel,busy:this.controlBusy,cached:this.panelIsCached,active,write:(endpoint,desired)=>{
      if(!currentContext())return;
      void this.setProperty(endpoint,desired);
      this.schedulePanelRefresh();
    }});
    const sliderProperty=target?.access.includes('write')?target:position??target;
    const slider=sliderProperty&&this.control({name:'Slider',props:{
      property:sliderProperty,label:'窗帘开合',unit:'%',theme:'curtain',curtainOpening:bindings?.opening,
      valueProperty:targetOp?.pending&&target?.access.includes('read')?target:position??target,
    }},device);
    if(slider)view.append(slider);
    if(!bindings)return view;
    const setting=bindings.openingProperty;
    const styles=curtainOpeningChoices(setting);
    const options=new Map(styles.map(({choice,opening})=>[choice.description,opening]));
    if(setting?.access.includes('write')&&styles.length>1&&options.size===styles.length&&new Set(options.values()).size===styles.length){
      view.append(this.control({name:'Selector',props:{
        property:setting,label:'开合方式',
        choiceOrder:choice=>styles.findIndex(option=>option.choice===choice),
        choiceLabel:description=>curtainOpeningLabels[options.get(description)!],
        choiceIcon:description=>options.get(description)==='double'?'curtain-open':options.get(description)==='single-left'?'back':'arrow',
      }},device));
    }
    const projected=operation?.pending&&meaning!=='pause'
      ?fromMotor?(meaning==='open'?100:meaning==='close'?0:undefined):Number(operation.target):undefined;
    const paint=(current:number,goal:number)=>{
      if(!slider||slider.dataset.interacting||rawPosition===undefined&&numericValue(raw?.target)===undefined&&projected===undefined)return;
      const value=projected??(rawPosition===undefined?numericValue(raw?.target)!:current);
      const output=slider.querySelector('.native-slider-value'),input=slider.querySelector<HTMLInputElement>('input');
      if(input?.hasAttribute('data-unread'))return;
      if(output)output.textContent=`${Math.round(value)}%`;
      slider.dataset.displayPosition=value.toFixed(2);
      slider.style.setProperty('--curtain-progress',`${value}%`);
      if(input){input.value=String(projected??(motion.moving?goal:value));input.setAttribute('aria-valuetext',`${Math.round(value)}%`);}
    };
    motion.attach(backdrop,motionKey,{position:rawPosition??numericValue(raw?.target),
      target:projected??numericValue(raw?.target)??(status===1?100:status===2?0:undefined),
      status,journey:curtainJourney(raw?.journey),pending:operation?.pending,paused:meaning==='pause',
      revision:operation?.revision,outcome:operation?.outcome},paint,()=>{
      const generation=motion.generation;
      void this.readProperties(true).then(()=>{
        if(!currentContext()||motion.generation!==generation)return;
        const report=curtainBindings(this.confirmedPanels.get(device.did),device.controlServiceId);
        const position=numericValue(report?.position),status=curtainStatus(report?.status);
        if(position!==undefined&&status!==1&&status!==2)motion.reconcile(position);
      });
    });
    return view;
  }

  private renderFanPage(device: Device): HTMLElement {
    return sharedDeviceViews.renderFanPage.call(this.presenterHost(), device);
  }

  private renderP69FanPage(device: Device): HTMLElement {
    const view=this.renderFanPage(device);
    const state=this.panel&&booleanValue(fanDetailBindings(device,this.panel).on);
    const directions=this.nativeP69DirectionPad(device,state!==true);
    if(directions)view.append(directions);
    return view;
  }

  private nativeP69DirectionPad(device: Device, disabledByPower: boolean): HTMLElement | undefined {
    const context=this.context,epoch=this.panelEpoch;
    if(!context)return;
    const card = element('section', 'native-card p69-manual-card', element('h3', '', '手动调节'));
    const disc = element('div', 'p69-direction-disc');
    const service = this.panel?.services.find(item => item.name === 'fan');
    for (const [name, direction, label] of [['turn-upward', 'up', '向上'], ['turn-left', 'left', '向左'], ['turn-right', 'right', '向右'], ['turn-downward', 'down', '向下']] as const) {
      const action = service?.actions.find(item => item.name === name);
      if(!action||!service||action.unsupportedReason||action.in.length)continue;
      const control = button('', `p69-direction p69-direction-${direction}`, () => void this.submitDirectAction(context,epoch,{action,inputs:[]},()=>!!this.panel&&
        booleanValue(fanDetailBindings(device,this.panel).on)===true), 'chevron');
      control.setAttribute('aria-label', label);
      control.disabled = !device.online||!!device.sharedReadOnly||disabledByPower||this.controlBusy||this.panelIsCached;
      disc.append(control);
    }
    if(disc.childElementCount){card.append(disc);return card;}
  }

  private renderAirConditionerPage(device: Device): HTMLElement {
    return sharedDeviceViews.renderAirConditionerPage.call(this.presenterHost(), device);
  }

  private nativeTemperatureControl(property: Property | undefined, device: Device, disabledByPower: boolean): HTMLElement {
    return sharedDeviceViews.nativeTemperatureControl.call(this.presenterHost(), property, device, disabledByPower);
  }

  private nativeClimateChoices(property: Property | undefined, title: string, device: Device, disabledByPower: boolean): HTMLElement {
    return sharedDeviceViews.nativeClimateChoices.call(this.presenterHost(), property, title, device, disabledByPower);
  }

  private renderPropertyEditor(property: Property, service: Service, device: Device, title = property.description || property.name): HTMLElement {
      title=devicePropertyLabel(property,title);
      // The schema's explicit-input slot retains the previous advanced form,
      // including write-only/string values and unbounded numeric properties.
      const row = element('div', 'property-row');
      row.dataset.control = 'PropertyEditor'; row.dataset.siid = String(property.siid); row.dataset.piid = String(property.piid); row.dataset.boundDeviceId = device.did;
      const label = element('label', 'property-label', title);
      const reading=propertyReading(property),recent=reading.source==='recent';
      const text = displayValue(recent?{...property,code:0,value:reading.value}:property);
      const value = element('span', `property-value${text===missingReadingText?' reading-unavailable':!recent&&property.code != null && property.code !== 0 ? ' value-error' : ''}`, text);
      row.append(element('div', 'property-heading', label, value));
      const reported = recent?'最近一次读取':reportedValueText(property);
      if (reported) {row.setAttribute('aria-description',reported);row.dataset.readingSource=recent?'recent':'reported';}
      if (property.access.includes('write')) {
        const reason = writeUnsupportedReason(property);
        if (reason) row.setAttribute('aria-description', [reported, reason].filter(Boolean).join(' · '));
        else {
          const input = this.propertyInput(property, `property-${service.siid}-${property.piid}`);
          label.htmlFor = input.id;
          input.disabled = !device.online || this.controlBusy;
          const save = button('应用', 'button button-small button-primary', () => {
            try { const value = coercePropertyInput(property, input.value); void this.setBoundProperty(property, value, device.did); }
            catch (error) { this.panelNotice = { tone: 'error', title: normalizeError(error).message }; this.render(); }
          });
          save.disabled = !device.online || this.controlBusy;
          row.append(element('div', 'property-editor', input, save));
          if (!property.access.includes('read')) input.setAttribute('aria-description', '此属性仅支持写入，无法回读确认；请观察设备实际反馈。');
          if (property.valueRange) row.append(element('p', 'field-help', `范围 ${property.valueRange[0]}–${property.valueRange[1]} · 步长 ${property.valueRange[2]}`));
        }
      } else row.append(element('span', 'read-only-label', '只读'));
      return row;
  }

  private propertyInput(property: Property, id: string): HTMLInputElement | HTMLButtonElement {
    return propertyEditorInput(property,id,this.panelDrafts.get(id),value=>{
      this.panelDrafts.set(id,value);
      const draftStatus=document.getElementById('draft-status');
      if(draftStatus)draftStatus.hidden=false;
    });
  }

  private operationKey(did:string,siid:number,piid:number):string{return JSON.stringify([did,siid,piid]);}
  private propertyDependencies(did:string,property:Property):{key:string;revision:number}[]{
    const panel=this.confirmedPanels.get(did)??(this.context?.did===did?this.panel:this.linkedPanels.get(did));
    if(!panel||property.name==='on')return [];
    const device=this.deviceIndex.find(this.snapshot?.devices,did);
    const category=device&&environmentCategory(device,panel),appliance=device&&applianceDetailCategory(device,panel);
    const same=(field:Property|undefined)=>field?.siid===property.siid&&field.piid===property.piid;
    const prerequisites:Property[]=[];
    if(device&&category==='fan'){
      const {on,mode,gear,continuous,horizontal,vertical,horizontalAngle,verticalAngle}=fanDetailBindings(device,panel);
      if(on&&[mode,gear,continuous,horizontal,vertical,horizontalAngle,verticalAngle].some(same))prerequisites.push(on);
      if(horizontal&&same(horizontalAngle))prerequisites.push(horizontal);
      if(vertical&&same(verticalAngle))prerequisites.push(vertical);
    }else if(device&&simpleClimateCategory(category)){
      const {on,mode,target,fan}=simpleClimateBindings(device,panel,category);
      if(on&&[mode,target,fan].some(same))prerequisites.push(on);
    }else if(device&&category==='air-purifier'){
      const bindings=airPurifierBindings(device,panel);
      if(bindings?.on&&[bindings.mode,bindings.fan,bindings.uv?.property,bindings.anion?.property,bindings.plasma?.property].some(same))
        prerequisites.push(bindings.on.property);
      if(bindings?.favorite&&bindings.mode&&same(bindings.fan))prerequisites.push(bindings.mode);
    }else if(device&&(category==='air-conditioner'||category==='air-condition-outlet')){
      const bindings=climateBindings(panel,undefined,device.controlServiceId);
      if(bindings&&[bindings.mode,bindings.target,bindings.fan,bindings.horizontal,bindings.vertical].some(same))
        prerequisites.push(bindings.on);
    }else if(device&&(appliance==='hood'||appliance==='integrated-stove'||appliance==='ceiling-fan')){
        const bindings=kitchenFanBindings(device,panel,appliance);
        if(bindings.on&&[bindings.mode,bindings.speed,bindings.swing?.property].some(same))prerequisites.push(bindings.on.property);
    }else{
      prerequisites.push(...panel.services.flatMap(s=>s.properties).filter(p=>p.siid===property.siid&&p.name==='on'));
    }
    return prerequisites.flatMap(p=>{
      const key=this.operationKey(did,p.siid,p.piid),op=this.propertyOps.get(key);
      return op?.pending?[{key,revision:op.revision}]:[];
    });
  }
  private startOptimisticProperty(property:Property,value:Json,did:string):boolean{
    if(!this.context)return false;
    const panel=did===this.context.did?this.panel:this.linkedPanels.get(did);
    const device=this.deviceIndex.find(this.snapshot?.devices,did);
    if(property.name==='color'&&!lightChannelBindings(panel,panel?.specType??device?.specType).some(({color})=>
      color?.siid===property.siid&&color.piid===property.piid))return false;
    const actual=(this.confirmedPanels.get(did)??panel)?.services.flatMap(s=>s.properties).find(p=>p.siid===property.siid&&p.piid===property.piid)??property;
    if(!panel||!device?.online||device.sharedReadOnly||!actual.access.includes('write')||writeUnsupportedReason(actual))return false;
    const key=this.operationKey(did,property.siid,property.piid);this.propertyContexts.set(key,{context:{...this.context,did},homeEpoch:this.homeEpoch});
    if(actual.name==='motor-control'||actual.name==='target-position'){
      const curtain=curtainBindings(panel,actual.siid);
      const alternate=actual.name==='motor-control'?curtain?.target:curtain?.motor;
      if(alternate){
        const alternateKey=this.operationKey(did,alternate.siid,alternate.piid);
        if(this.propertyOps.get(alternateKey)?.pending)this.propertyOps.cancel(alternateKey,false);
      }
    }
    const dependencies=this.propertyDependencies(did,actual);
    this.panelNotice=undefined;this.propertyOps.write(key,value,actual.value??null,dependencies);return true;
  }
  private recentPanel={epoch:-1,values:new Map<string,NonNullable<Property['recentObservation']>>()};
  private acceptPanel(panel:DevicePanel,readVersion:number,passive=false,washerObservedAt?:number):void{
    if(washerObservedAt!==undefined&&this.context?.did===panel.did){
      const device=this.currentDevice();
      if(washerPageEligible(device,panel))this.washerReadAt=panel.washerRuntime?.state&&panel.washerRuntime.state!=='unknown'?washerObservedAt:undefined;
      const category=device&&applianceDetailCategory(device,panel);
      if(category==='dishwasher'||category==='sterilizer')this.kitchenCycleReadAt=washerObservedAt;
    }
    const previous=this.confirmedPanels.get(panel.did);
    const carried=new Set<Property>();
    panel={...panel,services:panel.services.map(s=>{
      const motionRevision=s.name==='curtain'?Math.max(-1,...s.properties.filter(p=>p.name==='motor-control'||p.name==='target-position')
        .map(p=>this.propertyOps.get(this.operationKey(panel.did,p.siid,p.piid))?.revision??-1)):-1;
      return {...s,properties:s.properties.map(p=>{
        const op=this.propertyOps.get(this.operationKey(panel.did,p.siid,p.piid));
        if(previous&&(op&&op.revision>readVersion||['current-position','status'].includes(p.name)&&motionRevision>readVersion)){
          const old=previous.services.find(s=>s.siid===p.siid)?.properties.find(q=>q.piid===p.piid);
          if(old){carried.add(old);return old;}
        }
        return p;
      })};
    })};
    this.confirmedPanels.set(panel.did,panel);
    this.confirmedPanelVersions.set(panel.did,readVersion);
    if(panel.did===this.context?.did&&this.cooking.actual&&!this.cooking.pending&&
      cookingCategory(panel.specType)&&!this.presentationRoute.changed)this.cooking.observe(panel);
    this.rememberDevice(panel);
    if(this.context?.did===panel.did)this.applyPanelPower(panel);
    let display=panel;
    if(this.context?.did===panel.did){
      if(this.recentPanel.epoch!==this.panelEpoch)this.recentPanel={epoch:this.panelEpoch,values:new Map()};
      const device=this.currentDevice(),now=Date.now(),values=this.recentPanel.values;
      if(!device?.online||device.sharedReadOnly)values.clear();
      else display={...panel,services:panel.services.map(s=>({...s,properties:s.properties.map(p=>{
        const key=`${p.siid}:${p.piid}`,old=values.get(key);
        if(isReadableValue(p)){if(!carried.has(p))values.set(key,{value:p.value!,expiresAt:now+30000});return p;}
        if(p.code===-704042011||p.code===-704010000||!passive||old&&old.expiresAt<=now){values.delete(key);return p;}
        return old?{...p,recentObservation:old}:p;
      })}))};
    }
    const merged=this.projectPanel(display,readVersion);
    this.linkedPanels.set(panel.did,merged);if(panel.did===this.context?.did)this.panel=merged;
  }
  private projectPanel(panel:DevicePanel,readVersion:number):DevicePanel{return {...panel,services:panel.services.map(service=>({...service,properties:service.properties.map(property=>{
      const key=this.operationKey(panel.did,property.siid,property.piid),view=this.propertyOps.display(key,property.value,readVersion);
      if(view.phase)return{...property,value:view.value,code:0,pending:view.phase};
      if(this.propertyOps.get(key)?.settledRevision&&this.propertyOps.get(key)!.settledRevision>readVersion)return{...property,value:view.value,code:0,pending:undefined};
      return property;
    })}))};}
  private propertyOperationChanged():void{
    const update=(panel:DevicePanel)=>({...panel,services:panel.services.map(service=>({...service,properties:service.properties.map(property=>{
      const key=this.operationKey(panel.did,property.siid,property.piid),cell=this.propertyOps.get(key);if(!cell)return property;
      if(cell.pending)return{...property,value:cell.target,code:0,pending:cell.phase};
      return property.pending||cell.settledRevision>(this.confirmedPanelVersions.get(panel.did)??0)?{...property,value:cell.confirmed,pending:undefined}:property;
    })}))});
    if(this.panel)this.panel=update(this.confirmedPanels.get(this.panel.did)??this.panel);for(const[did,panel]of this.linkedPanels)this.linkedPanels.set(did,update(this.confirmedPanels.get(did)??panel));
    const settled=this.propertyOps.lastSettled;if(settled&&settled.settledRevision>this.operationNoticeRevision){this.operationNoticeRevision=settled.settledRevision;if(settled.outcome==='rejected'){this.panelNotice=undefined;this.uiNotice=undefined;}}
    if(this.context)this.render(true);
    this.homeCardChanged();
  }
  private async propertyRequest(key:string,value:Json,read:boolean):Promise<PropertyReply>{
    if(read)return this.propertyTransport(key,value,true);const revision=this.propertyOps.get(key)?.revision,did=(JSON.parse(key)as[string])[0];
    return this.serializeDevice(did,()=>this.propertyOps.get(key)?.revision!==revision||!this.propertyOps.get(key)?.pending?Promise.resolve({outcome:'pending' as const,message:'已由最新操作替代'}):this.propertyTransport(key,value,false));
  }
  private pendingDeviceSends=0;
  private serializeDevice<T>(did:string,send:()=>Promise<T>):Promise<T>{this.pendingDeviceSends++;const task=(this.deviceSends.get(did)??Promise.resolve()).then(send).finally(()=>{this.pendingDeviceSends--;});this.deviceSends.set(did,task.then(()=>{},()=>{}));return task;}
  private async propertyTransport(key:string,value:Json,read:boolean):Promise<PropertyReply>{
    const binding=this.propertyContexts.get(key);if(!binding)throw {kind:'staleContext',message:'设备已经关闭。'};
    const[did,siid,piid]=JSON.parse(key) as [string,number,number],context={...binding.context},version=this.propertyOps.version;
    const current=()=>binding.homeEpoch===this.homeEpoch&&this.snapshot?.homeId===context.homeId&&this.snapshot.generation===context.generation;
    try{
      if(!current())throw {kind:'staleContext',message:'家庭已经切换，未发送排队操作。'};
      if(binding.homePower){

        const intent=value?'on':'off';const r=await(read?this.transport.confirmHomeCard(context,intent):this.transport.changeHomeCard(context,intent));if(!current())throw {kind:'staleContext',message:'家庭已经切换。'};if(r.card&&this.homeCards)this.homeCards={...this.homeCards,cards:this.homeCards.cards.map(c=>c.did===did?r.card!:c)};return{outcome:r.verified?'confirmed':'pending',actual:r.actual==='on'?true:r.actual==='off'?false:undefined,message:r.message};}
      const confirmed=this.confirmedPanels.get(did);
      if(!read&&binding.playbackEpoch!==undefined){
        const device=this.currentDevice();
        if(binding.playbackEpoch!==this.panelEpoch||!sameContext(context,this.context)||this.presentationRoute.changed||
          this.panelIsCached||!device?.online||device.sharedReadOnly||!confirmed||!audioDetailEligible(device,confirmed))
          throw {kind:'staleContext',message:''};
        const audio=audioBindings(device,confirmed),state=playbackBinding(audio.state);
        const command=state&&state.property.siid===siid&&state.property.piid===piid?
          value===state.playing?audio.play:value===state.paused?audio.pause:undefined:undefined;
        if(!command)throw {kind:'unsupported',message:''};
        if(command===audio.play){
          const availability=this.speaker.playbackStatus(audio);
          if(!availability.resumable&&!(availability.playing&&audio.hasSong!==false))throw {kind:'unavailable',message:''};
        }
        await this.transport.runAction(context,command.action.siid,command.action.aiid,command.inputs);
        return {outcome:'pending',message:''};
      }
      const p=confirmed?.services.find(s=>s.siid===siid)?.properties.find(p=>p.piid===piid);
      const curtain=p?.name==='motor-control'||p?.name==='target-position'?curtainBindings(confirmed,siid):undefined;
      const targetPosition=curtain?.position;
      const range=targetPosition?.valueRange;
      const position=binding.homeCurtain?{siid:2,piid:4}:
        p?.name==='target-position'&&range&&typeof value==='number'&&value>=range[0]&&value<=range[1]&&
        Math.abs((value-range[0])/range[2]-Math.round((value-range[0])/range[2]))<1e-7?targetPosition:undefined;
      const writeOnlyMotor=p===curtain?.motor&&!!p&&!p.access.includes('read');
      const meaning=writeOnlyMotor&&p?curtainMotorMeaning(p,value):undefined;
      const feedback=curtain&&meaning?curtainFeedback(curtain,meaning):undefined;
      const expected=feedback?.value??value,observed=feedback?.property??position;
      if(read&&writeOnlyMotor&&!feedback)throw {kind:'readbackFailed',message:''};
      const result=await(read?this.transport.confirmProperty(context,observed?.siid??siid,observed?.piid??piid,expected):
        this.transport.setProperty(context,siid,piid,value));
      if(!current())throw {kind:'staleContext',message:'家庭已经切换。'};
      if(result.panel.did!==did)throw {kind:'protocol',message:'设备回读标识不匹配，仍待确认。'};
      const actual=result.panel.services.find(service=>service.siid===(observed?.siid??siid))?.properties.find(property=>property.piid===(observed?.piid??piid));
      this.acceptPanel(result.panel,version);
      if(writeOnlyMotor)return {outcome:read&&actual?.code===0&&actual.value===expected?'confirmed':'pending',actual:undefined,message:result.message};
      return{outcome:(position?actual&&isReadableValue(actual)&&actual.value===value:result.verified)?'confirmed':'pending',actual:actual&&isReadableValue(actual)?actual.value:undefined,message:result.message};
    }catch(error){const failure=normalizeError(error);if(current())this.handleSessionError(failure);throw failure;}
  }
  private async setBoundProperty(property: Property, value: Json, did: string): Promise<void> {
    if (did === this.context?.did) { await this.setProperty(property, value); return; }
    if(this.startOptimisticProperty(property,value,did))return;
    if (!this.context || this.controlBusy) return;
    const device = this.currentDevice();
    const target = device && splitChildren(this.snapshot?.devices ?? [], device).find(item => item.did === did);
    const reason = controlReason(property, !!target?.online, false);
    if (!target || reason) { this.panelNotice = { tone: 'warning', title: reason ?? '设备分组已变化，请重新打开设备。' }; this.render(); return; }
    const context = { ...this.context }; const epoch = this.panelEpoch;
    this.controlBusy = true; this.panelNotice = undefined; this.render();
    try {
      const result = await this.transport.setProperty({ ...context, did }, property.siid, property.piid, value);
      if (epoch !== this.panelEpoch || !sameContext(context, this.context)) return;
      if (result.panel.did !== did) throw new Error('控制回读的按键不匹配，请重新读取状态。');
      this.linkedPanels.set(did, result.panel);
      this.panelNotice = result.verified?undefined:{tone:'warning',title:'设备状态尚未确认',message:result.message};
    } catch (error) {
      if (epoch !== this.panelEpoch || !sameContext(context, this.context)) return;
      const appError = normalizeError(error); this.panelNotice = { tone: 'error', title: appError.message }; this.handleSessionError(appError);
    } finally {
      if (epoch === this.panelEpoch && sameContext(context, this.context)) { this.controlBusy = false; this.render(); this.schedulePanelRefresh(); }
    }
  }

  private async setProperty(property: Property, value: Json): Promise<void> {
    if(this.presentationRoute.changed)return;
    if(this.context&&this.startOptimisticProperty(property,value,this.context.did))return;
    if (!this.context || this.controlBusy) return;
    const unsupportedReason = writeUnsupportedReason(property);
    if (unsupportedReason) { this.panelNotice = { tone: 'warning', title: unsupportedReason }; this.render(); return; }
    const context = { ...this.context }; const epoch = this.panelEpoch;
    this.controlBusy = true; this.panelNotice = undefined; this.render();
    try {
      const result = await this.serializeDevice(context.did,()=>this.transport.setProperty(context, property.siid, property.piid, value));
      if (epoch !== this.panelEpoch || !sameContext(context, this.context)) return;
      if (result.panel.did !== context.did) throw new Error('控制返回的设备不匹配，请重新读取状态。');
      this.acceptPanel(result.panel,this.propertyOps.version);
      this.panelDrafts.delete(`property-${property.siid}-${property.piid}`);
      this.panelNotice = result.verified?undefined:{tone:'warning',title:'设备状态尚未确认',message:result.message};
    } catch (error) {
      if (epoch !== this.panelEpoch || !sameContext(context, this.context)) return;
      const appError = normalizeError(error); this.panelNotice = { tone: 'error', title: appError.message }; this.handleSessionError(appError);
    } finally {
      if (epoch === this.panelEpoch && sameContext(context, this.context)) { this.controlBusy = false; this.render(); }
    }
  }

  private toiletSetting?:string;
  private directActions=new Set<string>();
  private directActionKey(context:DeviceContext,epoch:number,{action,inputs}:{action:Action;inputs:Json[]}):string{
    return JSON.stringify([epoch,context.homeId,context.generation,context.did,action.siid,action.aiid,inputs]);
  }
  private async submitDirectAction(context:DeviceContext,epoch:number,command:{action:Action;inputs:Json[]},allowed?:()=>boolean):Promise<void>{
    const {action,inputs}=command,key=this.directActionKey(context,epoch,command);
    if(this.directActions.has(key))return;
    const current=()=>epoch===this.panelEpoch&&sameContext(context,this.context)&&!this.presentationRoute.changed;
    const queuedAt=Date.now();
    this.directActions.add(key);
    this.render(true);
    try{
      const submitted=await this.serializeDevice(context.did,()=>{
        if(!current()||this.panelIsCached||!this.currentDevice()?.online||this.currentDevice()?.sharedReadOnly||allowed?.()===false||Date.now()-queuedAt>=30000)
          return Promise.resolve(false);
        return this.transport.runAction(context,action.siid,action.aiid,inputs).then(()=>true);
      });
      if(submitted&&current())void this.readProperties();
    }catch(error){if(current())this.handleSessionError(normalizeError(error));}
    finally{
      this.directActions.delete(key);
      if(current())this.render(true);
    }
  }

  private async logout(): Promise<void> {
    if (this.logoutBusy) return;
    this.logoutBusy = true; this.render();
    try {
      await this.transport.logout();
      ++this.loginEpoch; ++this.homeEpoch;
      if (this.loginTimer) clearTimeout(this.loginTimer);
      if (this.homeRefreshTimer) clearTimeout(this.homeRefreshTimer);
      this.session = undefined;this.accountProfile=undefined;this.profileError=false;this.homes = []; this.selectedHomeId = ''; this.snapshot = undefined;
      this.households.setAccount(null);
      this.clearPanel(); this.resetLocalView(); this.homeError = undefined; this.sessionNotice = undefined; this.loginError = undefined; this.loginState = 'idle'; this.homeBusy = false;
    } catch (error) { this.homeError = normalizeError(error); }
    this.logoutBusy = false; this.render();
  }
  private control(node: ControlNode, device: Device): HTMLElement {
    const context=this.context?{...this.context}:undefined,epoch=this.panelEpoch;
    const current=()=>epoch===this.panelEpoch&&sameContext(context,this.context);
    const control = renderControl(node, { device, busy:this.panelIsCached, write: (property, value) => { if(current())void this.setBoundProperty(property, value, device.did); }, error: error => { if(current()){this.panelNotice = { tone: 'error', title: normalizeError(error).message }; this.render();} },interactionEnded:()=>{if(current())this.render(true);} });
    control.dataset.boundDeviceId = device.did;
    return control;
  }


  private renderOutletPage(device: Device): HTMLElement {
    return sharedDeviceViews.renderOutletPage.call(this.presenterHost(), device);
  }


}
