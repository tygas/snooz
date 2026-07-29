var hasDocument = typeof document !== 'undefined';
var hasWindow = typeof window !== 'undefined';
var colours = typeof gradientSteps === 'function' ? gradientSteps('#F3B845', '#DF4E76', 100) : [];

function getBrowser() {
    if (typeof navigator !== 'undefined' && !!navigator.userAgent.match(/safari/i) && !navigator.userAgent.match(/chrome/i) && hasDocument && typeof document.body.style.webkitFilter !== 'undefined') return 'safari';
    if (hasWindow && !!window.sidebar) return 'firefox';
    return 'chrome';
}

/*	ASYNCHRONOUS FUNCTIONS	*/

/*	GET 	*/
async function getSnoozedTabs(ids) {
    var p = await new Promise(r => chrome.storage.local.get('snoozed', r));
    if (!p.snoozed) return [];
    if (!ids || (ids.length && ids.length === 0)) return p.snoozed;
    var found = p.snoozed.filter(s => s.id && (ids.length ? ids.includes(s.id) : ids === s.id));
    return found.length === 1 ? found[0] : found;
}

async function getOptions(keys) {
    var p = await new Promise(r => chrome.storage.local.get('snoozedOptions', r));
    if (!p.snoozedOptions) return [];
    if (!keys) return p.snoozedOptions;
    if (typeof keys === 'string') return p.snoozedOptions[keys];
    return Object.keys(p.snoozedOptions).filter(k => keys.includes(k)).reduce((o, k) => {
        o[k] = p.snoozedOptions[k];
        return o
    }, {});

}

async function getTabsInWindow(active) {
    if (getBrowser() === 'safari') active = true;
    var p = new Promise(r => chrome.tabs.query({active: active, currentWindow: true}, r));
    if (!active) return p;
    var tabs = await p;
    return tabs[0];
}

async function getAllWindows() {
    return new Promise(r => chrome.windows.getAll({windowTypes: ['normal']}, r));
}

async function getTabId(url) {
    var tabsInWindow = await getTabsInWindow();
    if (!tabsInWindow.length) tabsInWindow = [tabsInWindow];
    var foundTab = tabsInWindow.find(t => t.url === url);
    return foundTab ? parseInt(foundTab.id) : false;
}

async function findTabAnywhere(url, tabDBId) {
    var wins = await getAllWindows();
    if (!wins || !wins.length) return false;
    for (const wid of wins.map(w => w.id)) {
        const tabs = await new Promise(r => chrome.tabs.query({windowId: wid}, r));
        if (url && tabs && tabs.some(t => t.url === url)) return tabs.find(t => t.url === url);
        if (!url && tabDBId && tabs && tabs.some(t => t.url.indexOf(tabDBId) > -1)) return tabs.find(t => t.url.indexOf(tabDBId) > -1);
    }
    return false;
}

async function getKeyBindings() {
    if (!chrome.commands) return [];
    return new Promise(r => chrome.commands.getAll(r));
}

function normalizeBlockedHostname(value) {
    try {
        var candidate = /^https?:\/\//i.test(value) ? value : `https://${value}`;
        return new URL(candidate).hostname.toLowerCase().replace(/^www\./, '');
    } catch (error) {
        return '';
    }
}

function isBlockableUrl(url) {
    return /^https?:\/\//i.test(url || '') && !!normalizeBlockedHostname(url);
}

function isPomodoroRunning(state, now = Date.now()) {
    return !!(state && state.running && Number(state.endsAt) > now);
}

async function getStorageSize() {
    if (getBrowser() !== 'firefox') return new Promise(r => chrome.storage.local.getBytesInUse(r));
    var tabs = await getSnoozedTabs();
    var options = await getOptions();
    return calcObjectSize(tabs) + calcObjectSize(options);
}

async function isIncognitoAllowed() {
    if (!chrome.extension || !chrome.extension.isAllowedIncognitoAccess) return false;
    return new Promise(r => chrome.extension.isAllowedIncognitoAccess(r));
}

/*	SAVE 	*/
async function saveOption(key, val) {
    if (!key || !val) return;
    var o = await getOptions();
    o[key] = val;
    await saveOptions(o);
}

async function saveOptions(o) {
    if (!o) return;
    return new Promise(r => chrome.storage.local.set({'snoozedOptions': o}, r));
}

async function saveTab(t) {
    if (!t || !t.id) return;
    var tabs = await getSnoozedTabs();
    if (tabs.some(tab => tab.id === t.id)) {
        tabs[tabs.findIndex(tab => tab.id === t.id)] = t;
    } else {
        tabs.push(t);
    }
    await saveTabs(tabs);
}

async function saveTabs(tabs) {
    if (!tabs) return;
    return new Promise(r => chrome.storage.local.set({'snoozed': tabs}, r));
}

/*	CREATE 	*/
async function createAlarm(when, willWakeUpATab) {
    bgLog(['Next Alarm at', dayjs(when).format('HH:mm:ss DD/MM/YY')], ['', willWakeUpATab ? 'yellow' : 'white'])
    await chrome.alarms.create('wakeUpTabs', {when});
}

async function createNotification(id, _title, imgUrl, message, force) {
    var n = await getOptions('notifications');
    if (n === 'sound') await playExtensionSound('sounds/appointed.mp3');
    if (!chrome.notifications || (n && n === 'off' && !force)) return;
    await chrome.notifications.create(id, {type: 'basic', iconUrl: chrome.runtime.getURL(imgUrl), title, message});
}

var creatingOffscreenDocument;

async function ensureOffscreenDocument() {
    if (!chrome.offscreen || !chrome.offscreen.createDocument) return false;
    var url = chrome.runtime.getURL('html/offscreen.html');
    if (chrome.runtime.getContexts) {
        var contexts = await chrome.runtime.getContexts({
            contextTypes: ['OFFSCREEN_DOCUMENT'],
            documentUrls: [url]
        });
        if (contexts && contexts.length) return true;
    }
    if (!creatingOffscreenDocument) {
        creatingOffscreenDocument = chrome.offscreen.createDocument({
            url: 'html/offscreen.html',
            reasons: [chrome.offscreen.Reason && chrome.offscreen.Reason.AUDIO_PLAYBACK ? chrome.offscreen.Reason.AUDIO_PLAYBACK : 'AUDIO_PLAYBACK'],
            justification: 'Play Snoozz notification sounds.'
        }).catch(e => {
            if (!e || !e.message || e.message.indexOf('Only a single offscreen document') === -1) throw e;
        }).finally(_ => creatingOffscreenDocument = null);
    }
    await creatingOffscreenDocument;
    return true;
}

async function playExtensionSound(path) {
    if (!path) return;
    if (typeof Audio !== 'undefined') {
        try {
            var audio = new Audio(chrome.runtime.getURL(path));
            audio.volume = 1;
            await audio.play();
            return;
        } catch (e) {
            // Fall back to the MV3 offscreen document below.
        }
    }
    try {
        if (!await ensureOffscreenDocument()) return;
        await chrome.runtime.sendMessage({target: 'offscreen', type: 'play-sound', src: chrome.runtime.getURL(path)});
    } catch (e) {
        // Sound playback is optional; notifications still work without it.
    }
}

async function createWindow(tabId, incognito) {
    if (tabId) return new Promise(r => chrome.windows.create({url: `/html/rise-and-shine.html#${tabId}`}, r));
    return new Promise(r => chrome.windows.create({incognito}, r));
}

const wait = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms) || 0)));

function normalizeChromeIds(ids) {
    return (Array.isArray(ids) ? ids : [ids])
        .map(id => Number(id))
        .filter(id => Number.isInteger(id) && id >= 0);
}

function getLastRuntimeErrorMessage() {
    return chrome.runtime && chrome.runtime.lastError ? chrome.runtime.lastError.message : '';
}

async function removeTabsById(tabIds) {
    const ids = normalizeChromeIds(tabIds);
    if (!ids.length) return false;
    return new Promise(resolve => {
        chrome.tabs.remove(ids.length === 1 ? ids[0] : ids, () => {
            const errorMessage = getLastRuntimeErrorMessage();
            if (errorMessage) console.warn('Could not close snoozed tab:', errorMessage);
            resolve(!errorMessage);
        });
    });
}

async function removeWindowById(windowId) {
    const [id] = normalizeChromeIds(windowId);
    if (id === undefined || !chrome.windows || !chrome.windows.remove) return false;
    return new Promise(resolve => {
        chrome.windows.remove(id, () => {
            const errorMessage = getLastRuntimeErrorMessage();
            if (errorMessage) console.warn('Could not close snoozed window:', errorMessage);
            resolve(!errorMessage);
        });
    });
}

async function closeSnoozedTarget(target) {
    if (!target) return false;
    if (target.windowId !== undefined && target.windowId !== null) return removeWindowById(target.windowId);
    if (target.tabId !== undefined && target.tabId !== null) return removeTabsById(target.tabId);
    return false;
}

async function sendRuntimeMessageSafely(message) {
    try {
        const result = chrome.runtime.sendMessage(message);
        if (result && typeof result.then === 'function') return await result;
        return result;
    } catch (error) {
        return undefined;
    }
}

function hasCloseTarget(target) {
    return !!(target && (target.windowId != null || target.tabId != null));
}

async function scheduleCloseAfterSnooze(target, delay = 0) {
    if (!hasCloseTarget(target)) return false;
    const payload = {...target, close: true, delay};
    const result = await sendRuntimeMessageSafely(payload);
    if (result && result.ok !== false && result.closed) return true;
    await wait(delay || 0);
    return closeSnoozedTarget(target);
}

/*	CONFIGURE	*/

async function setTheme() {
    if (!hasDocument) return;
    var t = await getOptions('theme');
    if (t === 'system') t = hasWindow && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    document.body.classList.toggle('dark', t === 'dark');
}

setTheme();

var HOUR_FORMAT = 12;
var ACTION_COUNT_BACKGROUND_COLOR = '#8B0000';

async function fetchHourFormat() {
    var t = await getOptions('hourFormat');
    HOUR_FORMAT = t && [24, 12].includes(t) ? t : 12;
}

async function updateBadge(cachedTabs, cachedBadge) {
    var num = 0;
    var badge = cachedBadge || await getOptions('badge');
    var tabs = cachedTabs || await getSnoozedTabs();
    tabs = sleeping(tabs);
    if (tabs.length > 0 && badge && ['all', 'today'].includes(badge)) num = badge === 'today' ? today(tabs).length : tabs.length;
    var action = chrome.action || chrome.browserAction;
    if (!action) return;
    action.setBadgeText({text: num > 0 ? num.toString() : ''});
    action.setBadgeBackgroundColor({color: ACTION_COUNT_BACKGROUND_COLOR});
}

function getActionApi() {
    return chrome.action || chrome.browserAction;
}

function getDefaultActionIconPath() {
    return {
        16: chrome.runtime.getURL('icons/ext-icon-16.png'),
        128: chrome.runtime.getURL('icons/ext-icon-128.png')
    };
}

function createPomodoroIconImageData(minutesLeft, size) {
    if (typeof OffscreenCanvas === 'undefined' && !hasDocument) return null;
    var canvas = typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(size, size)
        : Object.assign(document.createElement('canvas'), {width: size, height: size});
    var ctx = canvas.getContext('2d');
    if (!ctx) return null;

    var fill = ACTION_COUNT_BACKGROUND_COLOR;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - Math.max(1, size * 0.04), 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.beginPath();
    ctx.arc(size * 0.34, size * 0.32, size * 0.16, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${Math.round(size * 0.42)}px system-ui, -apple-system, BlinkMacSystemFont, sans-serif`;
    ctx.fillText(String(minutesLeft), size / 2, size / 2 + size * 0.02);

    return ctx.getImageData(0, 0, size, size);
}

async function setPomodoroActionIcon(remainingSeconds, running) {
    var action = getActionApi();
    if (!action) return;
    if (!running || remainingSeconds == null || remainingSeconds <= 0) {
        return action.setIcon({path: getDefaultActionIconPath()});
    }

    var minutesLeft = Math.max(1, Math.ceil(remainingSeconds / 60));
    var imageData = {};
    [16, 32, 48, 128].forEach(size => {
        var icon = createPomodoroIconImageData(minutesLeft, size);
        if (icon) imageData[size] = icon;
    });

    if (Object.keys(imageData).length === 0) return action.setIcon({path: getDefaultActionIconPath()});
    return action.setIcon({imageData});
}

/*	OPEN 	*/

// open tab for an extension page
async function openExtensionTab(url) {
    if (getBrowser() === 'safari') url = chrome.runtime.getURL(url);
    var tabs = await getTabsInWindow();
    if (getBrowser() === 'safari' && !tabs.length) tabs = [tabs];
    var extTabs = tabs.filter(t => isDefault(t));
    if (extTabs.length === 1) {
        chrome.tabs.update(extTabs[0].id, {url, active: true})
    } else if (extTabs.length > 1) {
        activeTab = extTabs.some(et => et.active) ? extTabs.find(et => et.active) : extTabs.reduce((t1, t2) => t1.index > t2.index ? t1 : t2);
        chrome.tabs.update(activeTab.id, {url, active: true});
        chrome.tabs.remove(extTabs.filter(et => et !== activeTab).map(t => t.id))
    } else {
        var activeTab = tabs.find(t => t.active);
        if (activeTab && ['New Tab', 'Start Page'].includes(activeTab.title)) {
            chrome.tabs.update(activeTab.id, {url})
        } else {
            chrome.tabs.create({url})
        }
    }
}

async function openTab(tab, windowId, automatic = false) {
    var windows = await getAllWindows();
    if (tab.incognito) {
        var w = windows.find(i => i.incognito) || await createWindow(undefined, tab.incognito);
        await new Promise(r => chrome.tabs.create({
            url: tab.url,
            active: false,
            pinned: tab.pinned,
            windowId: w.id
        }, r));
    } else if (!windows || !windows.filter(w => !w.incognito).length) {
        await new Promise(r => chrome.windows.create({url: tab.url}, r));
    } else {
        await new Promise(r => chrome.tabs.create({url: tab.url, active: false, pinned: tab.pinned, windowId}, r));
    }
    if (!automatic) return;
    var msg = `${tab.title} -- snoozed ${dayjs(tab.timeCreated).fromNow()}`;
    createNotification(tab.id, 'A tab woke up!', 'icons/logo.svg', msg);
}

async function openSelection(t, automatic = false) {
    var targetWindowID = null, windows = await getAllWindows();
    if (!windows || !windows.length || t.newWindow) {
        var window = await createWindow(undefined, t.incognito);
        targetWindowID = window.id;
    }
    for (var s of t.tabs) await openTab(s, targetWindowID);
    if (!automatic) return;
    var msg = `These tabs were put to sleep ${dayjs(t.timeCreated).fromNow()}`;
    createNotification(t.id, `${t.title.split(' ')[0]} tabs woke up!`, 'icons/logo.svg', msg);
}

async function openWindow(t, automatic = false) {
    var targetWindowID, currentWindow = await getTabsInWindow();
    if (currentWindow.length && (currentWindow.filter(isDefault).length === currentWindow.length || (typeof t.newWindow === 'boolean' && t.newWindow === false))) {
        await openExtensionTab(`/html/rise-and-shine.html#${t.id}`);
        targetWindowID = currentWindow[0].windowId;
    } else {
        var window = await createWindow(t.id);
        targetWindowID = window.id;
    }

    // send message to map browser tabs to tab-list in rise-and-shine.html
    var loadingCount = 0;
    chrome.tabs.onUpdated.addListener(async function cleanTabsAfterLoad(id, state, _title) {
        if (loadingCount > t.tabs.length) {
            chrome.runtime.sendMessage({startMapping: true});
            chrome.tabs.onUpdated.removeListener(cleanTabsAfterLoad)
        }
        if (state.status === 'loading' && state.url) loadingCount++;
    });

    for (var s of t.tabs) await openTab(s, targetWindowID);
    chrome.windows.update(targetWindowID, {focused: true});

    if (!automatic) return;
    var msg = `This window was put to sleep ${dayjs(t.timeCreated).fromNow()}`;
    createNotification(t.id, 'A window woke up!', 'icons/logo.svg', msg);
}

async function editSnoozed(tabId, snoozeTime, duplicating) {
    var t = await getSnoozedTabs(tabId);
    ['startUp', 'opened', 'deleted', 'repeat', 'paused'].forEach(prop => delete t[prop]);
    t.wakeUpTime = snoozeTime === 'startup' ? dayjs().add(20, 'y').valueOf() : dayjs(snoozeTime).valueOf();
    t.timeCreated = dayjs().valueOf();
    t.id = duplicating ? getRandomId() : t.id;
    if (snoozeTime === 'startup') t.startUp = true;
    await saveTab(t);
    return duplicating ? {duped: true} : {edited: true}
}

async function editRecurringSnoozed(tabId, data, duplicating) {
    var t = await getSnoozedTabs(tabId);
    ['startUp', 'opened', 'deleted', 'paused'].forEach(prop => delete t[prop]);
    t.wakeUpTime = await calculateNextSnoozeTime(data);
    t.timeCreated = dayjs().valueOf();
    if (data.type === 'startup') t.startUp = true;
    t.repeat = data;
    t.id = duplicating ? getRandomId() : t.id;
    await saveTab(t);
    return duplicating ? {duped: true} : {edited: true}
}

async function editSnoozeRecurring(tabId, data,) {
    var t = await getSnoozedTabs(tabId);
    ['startUp', 'opened', 'deleted', 'repeat', 'paused'].forEach(prop => delete t[prop]);
    if (data.type === 'startup') t.startUp = true;
    t.wakeUpTime = await calculateNextSnoozeTime(data);
    t.modifiedTime = dayjs().valueOf();
    t.repeat = data;
    t.paused = false;
    await saveTab(t);
    return {edited: true}
}

/*		SNOOZING 	*/
async function snoozeTab(snoozeTime, overrideTab) {
    const activeTab = overrideTab || await getTabsInWindow(true);
    if (!activeTab || !activeTab.url) return {};
    const sleepyTab = {
        id: getRandomId(),
        title: activeTab.title || getBetterUrl(activeTab.url),
        url: activeTab.url,
        ...(activeTab.pinned ? {pinned: true} : {}),
        ...(activeTab.incognito ? {incognito: true} : {}),
        wakeUpTime: snoozeTime === 'startup' ? dayjs().add(20, 'y').valueOf() : dayjs(snoozeTime).valueOf(),
        timeCreated: dayjs().valueOf(),
    };
    if (snoozeTime === 'startup') sleepyTab.startUp = true;
    await saveTab(sleepyTab);
    sendRuntimeMessageSafely({logOptions: ['tab', sleepyTab, snoozeTime]});
    const tabId = activeTab.id != null ? activeTab.id : await getTabId(activeTab.url);
    if (tabId == null || tabId === false) return {tabDBId: sleepyTab.id};
    return {tabId, tabDBId: sleepyTab.id};
}

async function snoozeWindow(snoozeTime, isASelection) {
    const tabsInWindow = await getTabsInWindow();
    let validTabs = tabsInWindow.filter(t => !isDefault(t) && isValid(t));
    if (isASelection) validTabs = validTabs.filter(t => t.highlighted);
    if (validTabs.length === 0) return {};
    if (validTabs.length === 1) {
        const response = await snoozeTab(snoozeTime, validTabs[0]);
        return response.tabId ? {tabId: response.tabId, tabDBId: response.tabDBId} : {};
    }
    let sleepyGroup = {
        id: getRandomId(),
        wakeUpTime: snoozeTime === 'startup' ? dayjs().add(20, 'y').valueOf() : dayjs(snoozeTime).valueOf(),
        timeCreated: dayjs().valueOf(),
        title: `${getTabCountLabel(validTabs)} from ${getSiteCountLabel(validTabs)}`,
        ...(validTabs.some(v => v.incognito) ? {incognito: true} : {}),
    };
    if (isASelection) {
        sleepyGroup.title = sleepyGroup.title.replace(' tab', ' selected tab');
        sleepyGroup.selection = true;
    }
    if (snoozeTime === 'startup') sleepyGroup.startUp = true;

    sleepyGroup = Object.assign(sleepyGroup, {
        tabs: validTabs.map(t => ({
            title: t.title,
            url: t.url,
            ...(t.pinned ? {pinned: true} : {})
        }))
    });
    await saveTab(sleepyGroup);
    sendRuntimeMessageSafely({logOptions: [isASelection ? 'selection' : 'window', sleepyGroup, snoozeTime]});
    return isASelection ? {tabId: validTabs.map(t => t.id), tabDBId: sleepyGroup.id} : {windowId: tabsInWindow.find(w => w.active).windowId, tabDBId: sleepyGroup.id};
}

async function snoozeRecurring(target, data) {
    const sleepyObj = {
        id: getRandomId(),
        timeCreated: dayjs().valueOf(),
        repeat: data,
        paused: false,
    };

    let activeTab;
    const tabsInWindow = await getTabsInWindow();
    let validTabs = tabsInWindow.filter(t => !isDefault(t) && isValid(t));
    if (target === 'tab') validTabs = validTabs.filter(t => t.active);
    if (target === 'selection') {
        validTabs = validTabs.filter(t => t.highlighted);
        sleepyObj.selection = true;
    }

    if (data.type === 'startup') sleepyObj.startUp = true;

    sleepyObj.wakeUpTime = await calculateNextSnoozeTime(data);

    if (validTabs.length === 0) return {};
    if (validTabs.length === 1 || target === 'tab') {
        activeTab = validTabs && validTabs.length ? validTabs[0] : await getTabsInWindow(true);
        if (!activeTab || !activeTab.url) return {};
        Object.assign(sleepyObj, {
            title: activeTab.title || getBetterUrl(activeTab.url),
            url: activeTab.url,
            ...(activeTab.pinned ? {pinned: true} : {}),
            ...(activeTab.incognito ? {incognito: true} : {}),
        });
    } else {
        Object.assign(sleepyObj, {
            title: `${getTabCountLabel(validTabs).replace(' tab', target === 'selection' ? ' selected tab' : ' tab')} from ${getSiteCountLabel(validTabs)}`,
            tabs: validTabs.map(t => ({
                title: t.title,
                url: t.url,
                ...(t.pinned ? {pinned: true} : {})
            }))
        });
    }
    await saveTab(sleepyObj);
    sendRuntimeMessageSafely({logOptions: [target, sleepyObj, sleepyObj.wakeUpTime]});
    if (target === 'tab') return {tabId: activeTab.id, tabDBId: sleepyObj.id};
    if (target === 'window') return {windowId: validTabs.find(w => w.active).windowId, tabDBId: sleepyObj.id};
    if (target === 'selection') return {tabId: validTabs.map(t => t.id), tabDBId: sleepyObj.id};
    return {};
}

async function getTimeWithModifier(choice) {
    var c = await getChoices([choice])
    var options = await getOptions(['morning', 'evening', 'popup']);
    var modifier = options.popup ? options.popup[choice] : '';
    options = upgradeSettings(options);
    var m = options[modifier] || [dayjs().hour(), dayjs().minute()];
    return dayjs(c.time).add(m[0], 'h').add(m[1], 'm');
}

async function getChoices(which) {
    var NOW = dayjs();
    var config = await getOptions(['morning', 'evening']);
    if (typeof config.morning === 'number' || typeof config.evening === 'number') config = upgradeSettings(config);
    var all = {
        'after-pomodoro': {
            label: 'After Pomodoro',
            repeatLabel: 'Every 24 Minutes',
            time: NOW.add(24, 'm'),
            timeString: 'Today',
            repeatTime: NOW.add(24, 'm').format(getHourFormat(true)),
            repeatTimeString: 'Starts at',
            repeat_id: 'pomodoro',
            menuLabel: 'for 24 minutes'
        },
        'startup': {
            label: 'On Next Startup',
            repeatLabel: 'Every Browser Startup',
            startUp: true,
            time: NOW.add(20, 'y'),
            timeString: '',
            repeatTime: NOW.add(20, 'y'),
            repeatTimeString: '',
            repeat_id: 'startup',
            menuLabel: 'till next startup'
        },
        'in-an-hour': {
            label: 'In One Hour',
            repeatLabel: 'Every hour',
            time: NOW.add(1, 'h'),
            timeString: NOW.add(1, 'h').dayOfYear() === NOW.dayOfYear() ? 'Today' : 'Tomorrow',
            repeatTime: NOW.add(1, 'h').format(getHourFormat(true)),
            repeatTimeString: `Starts at`,
            repeat_id: 'hourly',
            menuLabel: 'for an hour'
        },
        'before-lunch': {
            label: 'Before Lunch',
            repeatLabel: 'Everyday, Before Lunch',
            time: NOW.startOf('d').add(11, 'h').add(30, 'm'),
            timeString: 'Today',
            repeatTime: NOW.startOf('d').add(11, 'h').add(30, 'm').format(getHourFormat(true)),
            repeatTimeString: 'Starts Tom at',
            repeat_id: 'daily',
            menuLabel: 'till before lunch',
            disabled: NOW.startOf('d').add(11, 'h').add(30, 'm').valueOf() < dayjs(),
        },
        'before-end-of-work': {
            label: 'Before End of Work',
            repeatLabel: 'Everyday, Before End of Work',
            time: NOW.startOf('d').add(16, 'h').add(30, 'm'),
            timeString: 'Today',
            repeatTime: NOW.startOf('d').add(16, 'h').add(30, 'm').format(getHourFormat(true)),
            repeatTimeString: 'Starts Tom at',
            repeat_id: 'daily',
            menuLabel: 'till before end of work',
            disabled: NOW.startOf('d').add(16, 'h').add(30, 'm').valueOf() < dayjs(),
        },
        'today-morning': {
            label: 'This Morning',
            repeatLabel: '',
            time: NOW.startOf('d').add(config.morning[0], 'h').add(config.morning[1], 'm'),
            timeString: 'Today',
            repeatTime: '',
            repeatTimeString: '',
            menuLabel: 'till this morning',
            disabled: NOW.startOf('d').add(config.morning[0], 'h').add(config.morning[1], 'm').valueOf() < dayjs(),
            repeatDisabled: true,
        },
        'today-evening': {
            label: getEveningLabel(config.evening[0]),
            repeatLabel: `Everyday, Now`,
            time: NOW.startOf('d').add(config.evening[0], 'h').add(config.evening[1], 'm'),
            timeString: 'Today',
            repeatTime: NOW.format(getHourFormat(true)),
            repeatTimeString: 'Starts Tom at',
            repeat_id: 'daily',
            menuLabel: 'till this evening',
            disabled: NOW.startOf('d').add(config.evening[0], 'h').add(config.evening[1], 'm').valueOf() < dayjs(),
        },
        'tom-morning': {
            label: 'Tomorrow Morning',
            repeatLabel: 'Every Morning',
            time: NOW.startOf('d').add(1, 'd').add(config.morning[0], 'h').add(config.morning[1], 'm'),
            timeString: NOW.add(1, 'd').format('ddd, D MMM'),
            repeatTime: NOW.startOf('d').add(config.morning[0], 'h').add(config.morning[1], 'm').format(getHourFormat(true)),
            repeatTimeString: `Starts ${NOW < NOW.startOf('d').add(config.morning[0], 'h').add(config.morning[1], 'm') ? 'Today' : 'Tom'} at`,
            repeat_id: 'daily_morning',
            menuLabel: 'till tomorrow morning'
        },
        'tom-evening': {
            label: getEveningLabel(config.evening[0], 'tomorrow'),
            repeatLabel: getEveningLabel(config.evening[0], 'everyday'),
            time: NOW.startOf('d').add(1, 'd').add(config.evening[0], 'h').add(config.evening[1], 'm'),
            timeString: NOW.add(1, 'd').format('ddd, D MMM'),
            repeatTime: NOW.startOf('d').add(config.evening[0], 'h').add(config.evening[1], 'm').format(getHourFormat(true)),
            repeatTimeString: `Starts ${NOW < NOW.startOf('d').add(config.evening[0], 'h').add(config.evening[1], 'm') ? 'Today' : 'Tom'} at`,
            repeat_id: 'daily_evening',
            menuLabel: 'till tomorrow evening'
        },
        'weekend': {
            label: 'Saturday',
            repeatLabel: 'Every Saturday',
            time: NOW.startOf('d').weekday(6),
            timeString: NOW.weekday(6).format('ddd, D MMM'),
            repeatTime: NOW.startOf('d').format(getHourFormat(true)),
            repeatTimeString: `${NOW.weekday(6).format('dddd')}s at`,
            repeat_id: 'weekends',
            menuLabel: 'till the weekend',
            // disabled: NOW.day() === 6,
        },
        'monday': {
            label: 'Next Monday',
            repeatLabel: 'Every Monday',
            time: NOW.startOf('d').weekday(NOW.startOf('d') < dayjs().startOf('d').weekday(1) ? 1 : 8),
            timeString: NOW.weekday(NOW.startOf('d') < dayjs().startOf('d').weekday(1) ? 1 : 8).format('ddd, D MMM'),
            repeatTime: NOW.startOf('d').format(getHourFormat(true)),
            repeatTimeString: `${NOW.weekday(1).format('dddd')}s at`,
            repeat_id: 'mondays',
            menuLabel: 'till next Monday'
        },
        'week': {
            label: 'Next Week',
            repeatLabel: 'Every ' + NOW.format('dddd'),
            time: NOW.startOf('d').add(1, 'week'),
            timeString: NOW.startOf('d').add(1, 'week').format('ddd, D MMM'),
            repeatTime: NOW.format(getHourFormat(true)),
            repeatTimeString: `${NOW.format('dddd')}s at`,
            repeat_id: 'weekly',
            menuLabel: 'for a week',
            // disabled: NOW.day() === 1,
            // repeatDisabled: NOW.day() === 1 || NOW.day() === 6,
        },
        'month': {
            label: 'Next Month',
            repeatLabel: 'Every Month',
            time: NOW.startOf('d').add(1, 'M'),
            timeString: NOW.startOf('d').add(1, 'M').format('ddd, D MMM'),
            repeatTime: NOW.format(getHourFormat(true)),
            repeatTimeString: `${getOrdinal(NOW.format('D'))} of Month`,
            repeat_id: 'monthly',
            menuLabel: 'for a month'
        },
    }
    return which && all[which] ? all[which] : all;
}

async function calculateNextSnoozeTime(data) {
    var NOW = dayjs(), TYPE = data.type, [HOUR, MINUTE] = data.time;
    if (TYPE === 'startup') {
        return NOW.add(20, 'y');
    } else if (TYPE === 'hourly') {
        var isNextHour = NOW.minute() >= MINUTE ? 1 : 0;
        return NOW.startOf('h').add(isNextHour, 'h').minute(MINUTE).valueOf();
    } else if (TYPE === 'daily') {
        var isNextDay = NOW.hour() > HOUR || (NOW.hour() === HOUR && NOW.minute() >= MINUTE) ? 1 : 0;
        return NOW.startOf('d').add(isNextDay, 'd').hour(HOUR).minute(MINUTE).valueOf();
    } else if (TYPE === 'daily_morning') {
        var [m_hour, m_minute] = await getOptions('morning');
        var isNextMorning = NOW.hour() > m_hour || (NOW.hour() === m_hour && NOW.minute() >= m_minute) ? 1 : 0;
        return NOW.startOf('d').add(isNextMorning, 'd').hour(m_hour).minute(m_minute).valueOf();
    } else if (TYPE === 'daily_evening') {
        var [e_hour, e_minute] = await getOptions('evening');
        var isNextEvening = NOW.hour() > e_hour || (NOW.hour() === e_hour && NOW.minute() >= e_minute) ? 1 : 0;
        return NOW.startOf('d').add(isNextEvening, 'd').hour(e_hour).minute(e_minute).valueOf();
    } else if (['weekends', 'mondays', 'weekly', 'monthly', 'custom'].includes(TYPE)) {
        var days = [];
        if (data.weekly) {
            var thisWeek = data.weekly, nextWeek = data.weekly.map(day => day + 7);
            days = nextWeek.concat(thisWeek).map(day => dayjs().startOf('w').add(day, 'd').hour(HOUR).minute(MINUTE));
        } else if (data.monthly) {
            var thisMonth = data.monthly.filter(d => d <= dayjs().daysInMonth()).map(d => dayjs().startOf('M').date(d).hour(HOUR).minute(MINUTE));
            var nextMonth = data.monthly.filter(d => d <= dayjs().add(1, 'M').daysInMonth()).map(d => dayjs().startOf('M').add(1, 'M').date(d).hour(HOUR).minute(MINUTE));
            days = nextMonth.concat(thisMonth);
        }
        return days.filter(d => d > NOW).pop().valueOf();
    }
    return false;
}

/* END ASYNC FUNCTIONS */
var getFaviconUrl = url => {
    if (url.indexOf('file://') === 0) return '../icons/file.svg'
    // return `https://icons.duckduckgo.com/ip3/${getHostname(url)}.ico`
    // return `https://www.google.com/s2/favicons?sz=64&domain_url=${getHostname(url)}`;
    return `https://besticon.herokuapp.com/icon?url=${getHostname(url)}&size=32..48..64&fallback_icon_color=${getColorForUrl(getHostname(url)).replace('#', '')}`;
}
var getColorForUrl = (url = 'snoozz.me') => colours[url.split('').map(c => c.charCodeAt(0)).reduce((a, b) => a + b) % 100];

var getHostname = url => {
    try {
        var h = new URL(url).hostname;
        return (h && h.length) ? h : undefined;
    } catch (e) {
        return undefined;
    }
}

var getBetterUrl = url => {
    try {
        var a = new URL(url);
        return a.hostname + a.pathname;
    } catch (e) {
        return url;
    }
}

var getTabCountLabel = tabs => `${tabs.length} tab${tabs.length === 1 ? '' : 's'}`

var getSiteCountLabel = tabs => {
    var count = tabs.map(t => getHostname(t.url)).filter((v, i, s) => s.indexOf(v) === i).length;
    return count > 1 ? `${count} different websites` : `${count} website`;
}

var getTabType = t => {
    if (t.tabs && t.selection) return 'selection';
    if (t.tabs) return 'window';
    return 'tab';
}

var verifyTab = tab => {
    if (!tab) return false;
    if (!tab.title) return false;
    if (!tab.id) return false;
    if (!tab.url && (!tab.tabs || !tab.tabs.length)) return false;
    if (!tab.wakeUpTime) return false;
    return !!tab.timeCreated;
}

var sleeping = tabs => tabs.filter(t => !t.opened);

var today = tabs => tabs.filter(t => t.wakeUpTime && dayjs(t.wakeUpTime).dayOfYear() === dayjs().dayOfYear() && dayjs(t.wakeUpTime).year() === dayjs().year())

var isDefault = tabs => tabs.title && ['nap room | snoozz', 'settings | snoozz', 'rise and shine | snoozz', 'New Tab', 'Start Page'].includes(tabs.title);

var isValid = tabs => {
    var validProtocols = ['http', 'https', 'ftp', 'chrome-extension', 'web-extension', 'moz-extension', 'extension'];
    if (getBrowser() === 'chrome') validProtocols.push('file');
    return tabs.url && validProtocols.includes(tabs.url.substring(0, tabs.url.indexOf(':')));
}

var isSameYear = (a, b) => dayjs(a).year() === dayjs(b).year();

var capitalize = s => s.toLowerCase().split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

var wrapInDiv = (attr, ...nodes) => {
    var div = Object.assign(document.createElement('div'), typeof attr === 'string' ? {className: attr} : attr);
    div.append(...nodes)
    return div;
}

var getRandomId = _ => [...Array(16)].map(_ => Math.random().toString(36)[2][Math.random() < .5 ? 'toLowerCase' : 'toUpperCase']()).join('');

var asc = (a, b) => a - b;
var desc = (a, b) => b - a;

var SIZES = {
    undefined: _ => 0,
    boolean: _ => 4,
    number: _ => 8,
    string: s => (new TextEncoder().encode(s)).length,
    object: o => !o ? 0 : Object.keys(o).reduce((total, key) => calcObjectSize(key) + calcObjectSize(o[key]) + total, 0)
}

const DEFAULT_OPTIONS = {
    morning: [9, 0],
    evening: [18, 0],
    hourFormat: 24,
    icons: 'human',
    theme: 'light',
    notifications: 'on',
    history: 30,
    badge: 'today',
    closeDelay: 1000,
    polling: 'on',
    napCollapsed: [],
    weekStart: 0,
    popup: {weekend: 'morning', monday: 'morning', week: 'morning', month: 'morning'},
    contextMenu: ['startup', 'in-an-hour', 'today-evening', 'tom-morning', 'weekend']
}

var calcObjectSize = obj => SIZES[typeof obj](obj);

var clipboard = text => {
    var el = Object.assign(document.createElement('textarea'), {innerText: text});
    document.body.append(el);
    el.select();
    document.execCommand('copy');
    el.remove();
}

var formatSnoozedUntil = t => {
    if (t.startUp || (t.repeat && t.repeat.type === 'startup')) return `Next ${capitalize(getBrowser())} Launch`;
    var ts = t.wakeUpTime;
    var date = dayjs(ts);
    if (date.dayOfYear() === dayjs().dayOfYear()) return (date.hour() > 17 ? 'Tonight' : 'Today') + date.format(` [@] ${getHourFormat(date.minute() !== 0)}`);
    if (date.dayOfYear() === dayjs().add(1, 'd').dayOfYear()) return 'Tomorrow' + date.format(` [@] ${getHourFormat(date.minute() !== 0)}`);
    if (date.week() === dayjs().week()) return date.format(`dddd [@] ${getHourFormat(date.minute() !== 0)}`);
    if (date.year() !== dayjs().year()) return date.format(`ddd, MMM D, YYYY`);
    return date.format(`ddd, MMM D [@] ${getHourFormat(date.minute() !== 0)}`);
}

var getHourFormat = showZeros => (HOUR_FORMAT && HOUR_FORMAT === 24) ? 'HH:mm' : `h${showZeros ? ':mm' : ''} A`;

var getEveningLabel = (hour, type) => {
    var t = 'evening', prefix = 'this ';
    if (type && type === 'tomorrow') prefix = 'tomorrow ';
    if (type && type === 'every') prefix = 'every ';
    if (hour && hour <= 16) t = 'afternoon';
    if (hour && hour >= 20) t = 'night';
    if (hour && hour >= 20 && !type) prefix = 'to';
    return capitalize(prefix + t)
}
var getOrdinal = num => {
    num = parseInt(num);
    if (num % 100 >= 11 && num % 100 <= 13) return `${num}th`;
    if (num % 10 === 1) return `${num}st`;
    if (num % 10 === 2) return `${num}nd`;
    if (num % 10 === 3) return `${num}rd`;
    return `${num}th`;
}

var resizeDropdowns = _ => {
    document.querySelectorAll('select').forEach(s => {
        s.addEventListener('change', e => {
            var d = Object.assign(document.createElement('select'), {style: {visibility: 'hidden', position: 'fixed'}});
            var o = Object.assign(document.createElement('option'), {innerText: e.target.options[e.target.selectedIndex].text});
            d.append(o);
            e.target.after(d);
            e.target.style.width = `${d.getBoundingClientRect().width}px`;
            d.remove();
        });
        s.dispatchEvent(new Event('change'));
    });
}

var getUrlParam = p => {
    var url = new URLSearchParams(window.location.search);
    return url.get(p);
}

var upgradeSettings = settings => {
    if (!settings) return;
    if (settings.morning && typeof settings.morning === 'number') settings.morning = [settings.morning, 0];
    if (settings.evening && typeof settings.evening === 'number') settings.evening = [settings.evening, 0];
    if (settings.popup && settings.timeOfDay) delete settings.timeOfDay;
    return settings;
}

var bgLog = (logs, colors, timestampColor = 'grey') => {
    var timestamp = dayjs().format('[%c]DD/MM/YY HH:mm:ss[%c] | ')
    logs = logs.map(l => '%c' + l + '%c').join(' ')
    colors.unshift(timestampColor);
    colors = colors.flatMap((v, i, a) => i !== a.length ? [v, ''] : v).map(c => {
        var colors = {
            green: 'limegreen',
            red: 'crimson',
            blue: 'dodgerblue',
            yellow: 'gold',
            pink: 'violet',
            grey: 'slategrey',
            white: 'navajowhite'
        }
        return 'color:' + (colors[c] || 'unset')
    })
    console.log(timestamp + logs, ...colors)
}

var showIconOnScroll = _ => {
    var header = document.querySelector('body > div.flex.center')
    var logo = document.querySelector('body > div.scroll-logo');
    if (!header || !logo) return;

    logo.addEventListener('click', _ => window.scrollTo({top: 0, behavior: 'smooth'}));
    document.addEventListener('scroll', _ => {
        if (logo.classList.contains('hidden') && window.pageYOffset > (header.offsetHeight + header.offsetTop)) logo.classList.remove('hidden')
        if (!logo.classList.contains('hidden') && window.pageYOffset <= (header.offsetHeight + header.offsetTop)) logo.classList.add('hidden')
    })
}
