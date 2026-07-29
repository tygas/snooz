var closeDelay = 1000, colorList = [], isInEditMode = false, isInDupeMode = false, iconTheme, debounce, snoozeInProgress = false;

function updateSnoozeTitle() {
	const title = document.querySelector('#snooze-panel .panel-title');
	if (!title) return;
	const activeTarget = document.querySelector('#targets .target.active');
	const target = activeTarget ? activeTarget.id : 'tab';
	title.textContent = target === 'tab' ? 'Snooze tab?' : 'Snooze Window?';
}

async function init() {
	isInEditMode = getUrlParam('type') && getUrlParam('type') === 'edit';
	isInDupeMode = getUrlParam('type') && getUrlParam('type') === 'clone';

	iconTheme = await getOptions('icons');
	if (!iconTheme) iconTheme = 'human';

	await fetchHourFormat();
	await buildChoices();
	await buildCustomChoice();
	await buildRepeatCustomChoice();
	setUpPopupTabs();
	await initHabitica();
	await initBlocklist();
	startClock();
	await initBookmarks();

	document.querySelectorAll('.nap-room-btn, .settings').forEach(btn => btn.addEventListener('click', el => {
		openExtensionTab(el.target.dataset.href);
		setTimeout(_ => window.close(), 100);
	}));
	document.querySelectorAll('.nap-room-btn, .settings').forEach(btn => btn.onkeyup = e => {
		if (e.which === 13 || e.which === 32) {
			openExtensionTab(btn.dataset.href);
			setTimeout(_ => window.close(), 100);
		}
	});
	chrome.runtime.onMessage.addListener(msg => {if (msg && msg.closePopup) window.close()});
	if (getBrowser() === 'firefox') {
		chrome.tabs.onActivated.addListener(_ => setTimeout(_ => window.close(), 50));
	}
	if (getBrowser() === 'safari') chrome.runtime.sendMessage({wakeUp: true});

	closeDelay = await getOptions('closeDelay');
	var tabs = await getSnoozedTabs();
	if (!(isInEditMode || isInDupeMode) && tabs && tabs.length) {
		var todayCount = sleeping(tabs).filter(t => dayjs(t.wakeUpTime).dayOfYear() === dayjs().dayOfYear() && dayjs(t.wakeUpTime).year() === dayjs().year()).length;
		if (todayCount > 0) document.querySelector('.upcoming').setAttribute('data-today', todayCount);
	}
	document.getElementById('repeat').addEventListener('change', toggleRepeat);

	document.addEventListener('keyup', e => {
		if (!document.getElementById('snooze-panel').classList.contains('active')) return;
		var isOverlayOpen = document.querySelector('.form-overlay').classList.contains('show');
		if (e.keyCode >= 49 && e.keyCode <= 58 && !isOverlayOpen) {
			var choices = document.querySelectorAll('.choice');
			var selectedChoice = choices && choices.length > 0 ? choices[e.keyCode - 48 - 1] : false;
			if (!selectedChoice || selectedChoice.classList.contains('disabled')) return;
			choices.forEach(c => c.classList.remove('focused'));
			selectedChoice.focus();
		}
		if (e.keyCode === 48 && !isOverlayOpen) {
			document.querySelectorAll('.choice').forEach(c => c.classList.remove('focused'))
			document.querySelector('.choice:last-of-type').focus();
		}
		if ((e.which === 13 || e.which === 32) && !isOverlayOpen) {
			selectedChoice = document.querySelector('.choice.focused');
			if (!selectedChoice) return;
			selectedChoice.click();
		}
		if (e.keyCode === 67 && !isOverlayOpen) document.querySelector('.custom-choice').click();
		if (e.keyCode === 67 && isOverlayOpen) document.querySelector('.overlay-close-btn').click();
		if (e.keyCode === 84 && !isOverlayOpen) document.getElementById('tab').click();
		if (e.keyCode === 87 && !isOverlayOpen) document.getElementById('window').click();
		if (e.keyCode === 83 && !isOverlayOpen) document.getElementById('selection').click();
		if (e.keyCode === 82) document.getElementById('repeat').click();
		if ((isInEditMode || isInDupeMode) && parent && parent.closeModalOnOutsideClick) parent.closeModalOnOutsideClick(e);
	});
	['mouseover', 'focus'].forEach(e => document.querySelector('.keyboard').addEventListener(e, _ => document.body.classList.add('show-shortcuts')));
	['mouseout', 'blur'].forEach(e => document.querySelector('.keyboard').addEventListener(e, _ => document.body.classList.remove('show-shortcuts')));
	if (isInEditMode || isInDupeMode) {
		initEditMode(isInDupeMode);
	} else {
		await buildTargets();
	}
	if ((isInEditMode || isInDupeMode) && parent && parent.resizePopupIframe) parent.resizePopupIframe();
}

function setUpPopupTabs() {
	document.querySelectorAll('.popup-tab').forEach(tab => tab.addEventListener('click', _ => {
		if (tab.dataset.panel === 'pomodoro-panel') {
			setTimeout(initPomoPanel, 0);
			setTimeout(populatePomoPanelTasks, 50);
		}
		if (tab.dataset.panel === 'bookmarks-panel') {
			setTimeout(updateBookmarksHint, 0);
		}
		if (tab.dataset.panel === 'habits-panel') setTimeout(initHabitTracker, 0);
		if (tab.dataset.panel === 'blocklist-panel') setTimeout(renderBlocklist, 0);
		togglePopupTab(tab.dataset.panel);
	}));
}
function togglePopupTab(panelId) {
	document.querySelectorAll('.popup-tab').forEach(tab => {
		var active = tab.dataset.panel === panelId;
		tab.classList.toggle('active', active);
		tab.setAttribute('aria-selected', active ? 'true' : 'false');
	});
	document.querySelectorAll('.popup-panel').forEach(panel => {
		var active = panel.id === panelId;
		panel.classList.toggle('active', active);
		panel.hidden = !active;
	});
}
async function initEditMode(isDupe) {
	togglePopupTab('snooze-panel');
	document.querySelector('.panel-title').innerText = isDupe ? 'Duplicate What?' : 'Edit What?'
	document.getElementById('targets').classList.add('hidden');
	document.querySelectorAll('.target').forEach(t => t.classList.remove('active'));
	document.querySelector('.footer').classList.add('hidden');
	var t = await getSnoozedTabs(getUrlParam('tabId'));
	if (t.repeat) document.getElementById('repeat').click();
	document.getElementById('preview-text').innerText = t.title;
	document.getElementById('preview-favicon').src = t.tabs ? `../icons/${iconTheme}/${t.selection ? 'selection' : 'window'}.png` : (getUrlParam('noImg') ? '../icons/unknown.png' : getFaviconUrl(t.url));
	document.getElementById(t.tabs ? (t.selection ? 'selection' : 'window') : 'tab').classList.add('active');
}
async function toggleRepeat(e) {
	if (document.querySelector('.repeat-choice.disabled')) return;
	var repeat = e.target.checked;
	var choices = await getChoices();
	Object.entries(choices).forEach(async ([name, o]) => {
		var c = document.getElementById(name);
		c.classList.toggle('disabled', ((!repeat && !!o.disabled) || (repeat && !!o.repeatDisabled)));
		c.classList.toggle('always-disabled', ((!repeat && !!o.disabled) || (repeat && !!o.repeatDisabled)));
		if (['weekend', 'monday', 'week', 'month'].includes(name)) o.time = await getTimeWithModifier(name);
		c.querySelector('.label .text').innerText = repeat ? o.repeatLabel : o.label;
		if (name !== 'startup') {
			c.querySelector('.date').innerText = repeat ? o.repeatTimeString : o.timeString;
			c.querySelector('.time').innerText = repeat ? o.repeatTime : dayjs(o.time).format(`${getHourFormat(dayjs(o.time).minute() !== 0)}`);
		}
		if (['weekend', 'monday', 'week', 'month'].includes(name)) c.querySelector('select').dispatchEvent(new Event('change'));
	});
	var custom = document.getElementById('custom');
	custom.querySelector('.label').innerText = repeat ? 'Choose a custom interval' : 'Choose your own time';
	document.querySelector('.repeat-container').classList.toggle('hidden', !repeat);
}

async function buildTargets() {
	var allTabs = await getTabsInWindow();
	if (!allTabs || !allTabs.length) return;
	if (!Array.isArray(allTabs)) allTabs = [allTabs];

	var activeTab = allTabs.find(at => at.active);
	var validTabs = allTabs.filter(t => !isDefault(t) && isValid(t));

	var isActiveTabValid = validTabs.includes(activeTab);
	document.getElementById('tab').classList.toggle('disabled', !isActiveTabValid);
	var isWindowValid = getBrowser() !== 'safari' && (validTabs.length > 1 || validTabs.length === 1 && !isActiveTabValid);
	document.getElementById('window').classList.toggle('disabled', !isWindowValid);
	var isSelectionValid = getBrowser() !== 'safari' && validTabs.length > 1 && activeTab.highlighted && validTabs.filter(t => t.highlighted).length > 1;
	document.getElementById('selection').classList.toggle('disabled', !isSelectionValid);

	document.querySelectorAll('.target').forEach(t => t.tabIndex = t.classList.contains('disabled') ? -1 : 0);
	document.querySelectorAll('.target').forEach(t => t.addEventListener('keyup', e => { if (e.which === 13) t.click() }));

	document.getElementById('group').style.display = 'none';

	if (isSelectionValid) {
		document.getElementById('selection').classList.add('active');
	} else if (isActiveTabValid) {
		document.getElementById('tab').classList.add('active');
	} else if (isWindowValid) {
		document.getElementById('window').classList.add('active');
	} else {
		document.querySelectorAll('.choice, .custom-choice, h3, .repeat-choice, #repeat').forEach(c => {c.classList.add('disabled');c.setAttribute('tabindex','-1')});
		return document.getElementById('preview-text').innerText = `Can't snooze this tab`;
	}
	updateSnoozeTitle();
	await generatePreview(document.querySelector('.target.active').id)

	document.querySelectorAll('.target').forEach(t => t.addEventListener('click', async _ => {
		if (t.classList.contains('disabled') || t.classList.contains('active')) return;
		document.querySelectorAll('.target').forEach(s => s.classList.remove('active'));
		t.classList.add('active');
		document.getElementById('icon').classList.toggle('flipped');
		updateSnoozeTitle();
		await generatePreview(t.id);
	}));
}

async function generatePreview(type) {
	var previewText = document.getElementById('preview-text');
	var previewIcon = document.getElementById('preview-favicon');

	var allTabs = await getTabsInWindow();
	if (!allTabs || !allTabs.length) return;
	if (!Array.isArray(allTabs)) allTabs = [allTabs];
	
	if (type === 'tab') {
		var a = allTabs.find(at => at.active)
		previewText.innerText = a.title;
		previewIcon.onload = _ => {if (previewIcon && previewIcon.height === 16 && previewIcon.width === 16) previewIcon.src = '../icons/unknown.png';}
		previewIcon.src = a.favIconUrl ? a.favIconUrl : (getBrowser() === 'safari' ? getFaviconUrl(a.url) : '../icons/unknown.png');
	} else if (type === 'window') {
		var validTabs = allTabs.filter(t => !isDefault(t) && isValid(t));
		previewText.innerText = `${getTabCountLabel(validTabs)} from ${getSiteCountLabel(validTabs)}`;
		previewIcon.src = `../icons/${iconTheme}/window.png`;
	} else if (type === 'selection') {
		validTabs = allTabs.filter(t => !isDefault(t) && isValid(t) && t.highlighted);
		previewText.innerText = `${validTabs.length} selected tabs from ${getSiteCountLabel(validTabs)}`;
		previewIcon.src = `../icons/${iconTheme}/selection.png`;
	} else {
		previewText.innerText = `Can't snooze this tab`;
	}
}

async function buildChoices() {
	var choices = await getChoices();
	var config = await getOptions(['popup']);
	colorList = gradientSteps('#F3B845', '#DF4E76', Math.ceil(Object.keys(choices).length / 2) + 1);
	document.querySelector('.section.choices').append(...(Object.entries(choices).map(([name, o], i) => {
		var iconSrc = name === 'before-lunch' ? '../icons/before-lunch.svg' : name === 'after-pomodoro' ? '../icons/tomato.svg' : `../icons/${iconTheme}/${name}.png`;
		var icon = Object.assign(document.createElement('img'), {src: iconSrc});
		
		var selectWrapper = '' 
		if (['weekend', 'monday', 'week', 'month'].includes(name)) {
			var s = config.popup && config.popup[name] ? config.popup[name] : 'morning';
			var morning = Object.assign(document.createElement('option'), {value: 'morning', innerText: 'Morning', selected: s === 'morning'});
			var evening = Object.assign(document.createElement('option'), {value: 'evening', innerText: 'Evening', selected: s === 'evening'});
			var now = Object.assign(document.createElement('option'), {value: 'now', innerText: 'Current Time', selected: s === 'now'});

			var select = document.createElement('select');
			select.tabIndex = -1;
			select.addEventListener('change', async e => {
				await savePopupOptions();
				// change time
				var t = await getTimeWithModifier(name);
				document.querySelector(`#${name} .time`).innerText = t.format(getHourFormat(t.minute() !== 0));
				// resize dropdown
				var d = Object.assign(document.createElement('select'), {style: {visibility: 'hidden', position: 'fixed'}});
				var o = Object.assign(document.createElement('option'), {innerText: e.target.options[e.target.selectedIndex].text});
				d.append(o);
				e.target.after(d);
				e.target.style.width = `${d.getBoundingClientRect().width}px`;
				d.remove();
			});
			select.append(morning, evening, now);
			selectWrapper = wrapInDiv({classList: 'select-wrapper'}, select);
		}

		var label = wrapInDiv({classList: 'label'}, wrapInDiv({className: 'text', innerText: o.label}), selectWrapper);
		var date = wrapInDiv({classList: 'date', innerText: o.timeString});
		var time = wrapInDiv({classList: 'time', innerText: dayjs(o.time).format(getHourFormat(dayjs(o.time).minute() !== 0))});

		var c = wrapInDiv({
			id: name,
			classList: `choice ${o.disabled ? 'disabled always-disabled' : ''}`,
			style: `--bg:${colorList[Math.floor(i / 2)]}`,
			tabIndex: o.disabled ? -1 : 0,
		}, wrapInDiv('', icon, label), o.startUp ? wrapInDiv() : wrapInDiv('', date, time));
		c.setAttribute('data-repeat-id', o.repeat_id);
		c.addEventListener('mouseover', _ => c.classList.add('focused'))
		c.addEventListener('mouseout', _ => c.classList.remove('focused'));
		if (['weekend', 'monday', 'week', 'month'].includes(name)) c.addEventListener('keydown', e => {
			if (!e || e.which !== 38 && e.which !== 40) return;
			var options = select.querySelectorAll('option');
			var current = Array.from(options).findIndex(o => o.selected);
			if (e.which === 38 && current > 0) options[current - 1].selected = true;
			if (e.which === 40 && current < options.length - 1) options[current + 1].selected = true;
			select.dispatchEvent(new Event('change'));
		})
		c.onclick = e => {
			if (c.classList.contains('disabled') || c.classList.contains('always-disabled')) return;
			if (!['OPTION', 'SELECT'].includes(e.target.nodeName)) snooze(o.startUp ? 'startup' : o.time, c);
		}
		c.onkeyup = e => {
			if (c.classList.contains('disabled') || c.classList.contains('always-disabled')) return;
			if (e.which === 13 || e.which === 32) snooze(o.startUp ? 'startup' : o.time, c);
		}
		return c
	})));
	document.querySelectorAll('.section.choices .choice select').forEach(s => s.dispatchEvent(new Event('change')));
}

async function buildRepeatCustomChoice() {
	var date = flatpickr('#monthly', {
		inline: true,
		mode: 'multiple',
		minDate: '2020-03-01',
		maxDate: '2020-03-31',
		onChange: validate,
		onValueUpdate: validate
	});
	var time = flatpickr('#repeat-time', {
		inline: true,
		enableTime: true,
		noCalendar: true,
		time_24hr: HOUR_FORMAT && HOUR_FORMAT === 24,
		defaultDate: dayjs().add(1, 'd').format('HH:mm'),
		onChange: validate,
		onValueUpdate: validate
	});
	var dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
	var firstDayOfWeek = await getOptions('weekStart') || 0;
	var config = await getOptions(['morning', 'evening']);
	dayNames.slice(firstDayOfWeek).concat(dayNames.slice(0, firstDayOfWeek)).forEach(day => {
		var span = Object.assign(document.createElement('span'), {innerText: day});
		span.setAttribute('data-value', dayNames.indexOf(day));
		span.addEventListener('click', _ => {
			span.classList.toggle('active')
			validate();
		});
		document.querySelector('.repeat-week-wrapper div').append(wrapInDiv({className: 'day-choice'}, span));
	});

	var reset = _ => {
		date.setDate([]);
		time.setDate(dayjs().format('HH:mm'));
		document.querySelectorAll('.day-choice span.active').forEach(s => s.classList.remove('active'));
		validate();
	}

	var validate = async _ => {
		await new Promise(r => setTimeout(r, 50));
		var isValid = false, isWeekly = document.querySelector('.repeat-interval.active').getAttribute('data-type') === 'weekly';
		document.querySelector('.date-display').innerText = `Select ${isWeekly ? 'days' : 'dates'}`;
		document.querySelector('.time-display').innerText = dayjs(time.selectedDates).format(getHourFormat(true));
		document.querySelector('.submit-btn').classList.toggle('disabled', true);
		document.getElementById('next-wakeup').innerText = '-';
		if (isWeekly) {
			var days = Array.from(document.querySelectorAll('.day-choice span.active')).map(s => parseInt(s.getAttribute('data-value')));
			if (days.length) {
				document.querySelector('.date-display').innerText = days.length <= 2 ? `${days.map(d => dayNames[d].substring(0,3 )).join(', ')} every week` : `${days.length} days every week`;
				isValid = true;
			}
		} else if (date.selectedDates.length) {
			var dates = date.selectedDates;
			isValid = true;
			document.querySelector('.date-display').innerText = dates.length === 1 ? `${dates.map(d => getOrdinal(dayjs(d).format('D'))).join(', ')} of every month` : `${dates.length} days every month`;
		} 
		document.querySelectorAll('.repeat-time-wrapper .action').forEach(a => {
			var action = a.getAttribute('data-value'), actionValue = dayjs();
			if (action === 'morning') actionValue = dayjs().startOf('d').add(config.morning[0], 'h').add(config.morning[1], 'm');
			if (action === 'evening') actionValue = dayjs().startOf('d').add(config.evening[0], 'h').add(config.evening[1], 'm');
			a.classList.toggle('disabled', dayjs(time.selectedDates).format('HHmm') === actionValue.format('HHmm'));
		});
		if (isValid) {
			var data = {type: 'custom', time: [dayjs(time.selectedDates).hour(), dayjs(time.selectedDates).minute()]};
			if (document.querySelector('.repeat-interval.active').getAttribute('data-type') === 'weekly') {
				data.weekly = Array.from(document.querySelectorAll('.day-choice span.active')).map(d => parseInt(d.getAttribute('data-value'))).sort(desc);
			} else {
				data.monthly = document.getElementById('monthly')._flatpickr.selectedDates.map(d => dayjs(d).date()).sort(desc);
			}
			var wakeUpTime = await calculateNextSnoozeTime(data);
			document.getElementById('next-wakeup').innerText = formatSnoozedUntil({wakeUpTime});
			document.querySelector('.submit-btn').classList.toggle('disabled', false);
		}
	}

	if (document.querySelector('.repeat-time-wrapper .f-am-pm')) document.querySelector('.repeat-time-wrapper .f-am-pm').addEventListener('click', validate);
	document.querySelector('.repeat-time-wrapper .reset-action').addEventListener('click', _ => {reset();validate()});

	document.querySelector('.repeat-month-wrapper .f-days').addEventListener('click', validate);
	document.querySelectorAll('.repeat-time-wrapper input').forEach(i => {
		i.addEventListener('blur', validate);
		i.addEventListener('increment', validate);
		i.addEventListener('keyup', e => {if (e.which && (e.which === 38 || e.which === 40)) validate()});
	});
	document.querySelectorAll('.repeat-time-wrapper .action').forEach(a => a.addEventListener('click', _ => {
		if (a.classList.contains('disabled')) return;
		var action = a.getAttribute('data-value'), actionValue = dayjs();
		if (action === 'morning') actionValue = dayjs().startOf('d').add(config.morning[0], 'h').add(config.morning[1], 'm');
		if (action === 'evening') actionValue = dayjs().startOf('d').add(config.evening[0], 'h').add(config.evening[1], 'm');
		time.setDate(actionValue.toDate());
		validate();
	}));

	document.getElementById('repeat').addEventListener('change', e => {if (e.target.checked) validate()});
	document.querySelectorAll('.repeat-interval').forEach(ri => ri.addEventListener('click', e => {
		if (e.target.classList.contains('active')) return;

		document.querySelectorAll('.repeat-interval').forEach(rs => rs.classList.remove('active'));
		e.target.classList.add('active');

		document.querySelectorAll('.repeat-section > div.r-section').forEach(rdw => rdw.classList.add('hidden'));
		if (e.target.getAttribute('data-type') === 'weekly') document.querySelector('.repeat-week-wrapper').classList.remove('hidden');
		if (e.target.getAttribute('data-type') === 'monthly') {
			document.querySelector('.repeat-month-wrapper').classList.remove('hidden');
			var m = document.querySelector('.repeat-month-wrapper'), days = Array.from(m.querySelectorAll('.dayContainer .f-day:not(.f-disabled):not(.nextMonthDay)'));
			var bounds = days.map(d => d.getBoundingClientRect()).map((b, i) => ({index: i, left: b.left, right: b.right, top: b.top, bottom: b.bottom}));
			var func = (x, y) => {
				bounds.filter(b => b.left <= x && x <= b.right && b.top <= y && y <= b.bottom).forEach(b => {
					date.setDate([...new Set(date.selectedDates.map(d => dayjs(d).format('YYYY-MM-DD')).concat(`2020-03-${days[b.index].innerText}`))])
				});
				validate();
			}
			var selectMultipleDates = evt => {
				clearTimeout(debounce);
				debounce = setTimeout(_ => func(evt.clientX, evt.clientY), 15);
			}
			m.addEventListener('mousedown', evt => {evt.preventDefault(); m.addEventListener('mouseover', selectMultipleDates)});
			m.addEventListener('mouseup', evt => {evt.preventDefault(); m.removeEventListener('mouseover', selectMultipleDates)});
			m.addEventListener('mouseleave', _ => {m.removeEventListener('mouseover', selectMultipleDates)});
		}
		validate();
	}));
}

async function buildCustomChoice() {
	var firstDayOfWeek = await getOptions('weekStart') || 0;
	var date = flatpickr('#date', {
		inline: true,
		defaultDate: dayjs().format('YYYY-MM-DD'),
		minDate: dayjs().format('YYYY-MM-DD'),
		locale: {firstDayOfWeek}
	});
	var time = flatpickr('#time', {
		inline: true,
		enableTime: true,
		noCalendar: true,
		time_24hr: HOUR_FORMAT && HOUR_FORMAT === 24,
		defaultDate: dayjs().format('HH:mm'),
		onChange: validate,
		onValueUpdate: validate
	});
	

	var getDateTime = _ => {
		return dayjs(dayjs(date.selectedDates).format('YYYY-MM-DD') + dayjs(time.selectedDates).format('HH:mm'))
	};

	var reset = _ => {
		var now = dayjs();
		time.setDate(now.format('HH:mm'));
		date.setDate(now.format('YYYY-MM-DD'));
	}

	var validate = async _ => {
		await new Promise(r => setTimeout(r, 50));
		var now = dayjs();
		document.querySelectorAll('.time-wrapper .action').forEach(action => {
			action.classList.toggle('disabled', (getDateTime().add(parseInt(action.getAttribute('data-value')), 'm') < now));
		});
		if (getDateTime() < now) reset()
		time.set('minTime', getDateTime().dayOfYear() === now.dayOfYear() ? now.format('HH:mm') : null);
		document.querySelector('.date-display').innerText = dayjs(date.selectedDates).format('ddd, D MMM');
		document.querySelector('.time-display').innerText = dayjs(time.selectedDates).format(getHourFormat(true));
		document.querySelector('.submit-btn').classList.toggle('disabled', getDateTime() <= now);
		return getDateTime() > now;
	}

	var submitButton = wrapInDiv({
		classList: 'submit-btn disabled',
		innerText: 'snoozz',
		onclick: async e => {
			if (e.target.classList.contains('disabled') || !(await validate())) return;
			snooze(getDateTime(), customChoice)
		}
	});

	var icon = Object.assign(document.createElement('img'), {src: `../icons/${iconTheme}/custom.png`})
	var label = wrapInDiv({classList: 'label', innerText: 'Choose your own time'})
	var customChoice = wrapInDiv({
		id: 'custom',
		classList: 'custom-choice',
		style: `--bg: ${colorList[colorList.length - 1]}`,
		tabIndex: 0,
		onclick: _ => {
			customChoice.classList.add('focused');
			document.querySelectorAll('.choice').forEach(c => {c.classList.add('disabled');c.setAttribute('tabindex','-1')});
			document.querySelector('.popup-checkbox input').setAttribute('tabindex', '-1');
			document.querySelector('.form-overlay').classList.add('show');
			document.querySelector('.keyboard').classList.remove('show');
		},
		onkeydown: e => {
			if (!e || e.which !== 13 && e.which !== 32) return;
			customChoice.classList.add('focused');
			document.querySelectorAll('.choice').forEach(c => {c.classList.add('disabled');c.setAttribute('tabindex','-1')});
			document.querySelector('.form-overlay').classList.add('show');
			document.querySelector('.keyboard').classList.remove('show');
		}
	}, wrapInDiv('', icon, label), wrapInDiv('custom-info', wrapInDiv('display', wrapInDiv('date-display'), wrapInDiv('time-display')), submitButton));
	document.querySelector('.section.choices').append(customChoice);
	customChoice.setAttribute('data-repeat-id', 'custom');
	customChoice.addEventListener('mouseover', _ => customChoice.classList.add('really-focused'))
	customChoice.addEventListener('mouseout', _ => customChoice.classList.remove('really-focused'))

	// attach listeners
	document.querySelector('.overlay-close-btn').addEventListener('click', _ => {
		customChoice.classList.remove('focused');
		document.querySelectorAll('.choice').forEach(c => {c.classList.remove('disabled');c.setAttribute('tabindex','0')});
		document.querySelector('.popup-checkbox input').setAttribute('tabindex', '0');
		document.querySelector('.form-overlay').classList.remove('show');
		document.querySelector('.keyboard').classList.add('show');
	})
	document.querySelectorAll('.time-wrapper .action').forEach(action => action.addEventListener('click', _ => {
		if (action.classList.contains('disabled')) return;
		var amount = parseInt(action.getAttribute('data-value'));
		if (Math.abs(amount) > 1000) {
			date.setDate(dayjs(date.selectedDates).add(amount, 'm').toDate());
		} else {
			if (dayjs(time.selectedDates).add(amount, 'm').dayOfYear() !== dayjs(time.selectedDates).dayOfYear()) {
				date.setDate(dayjs(date.selectedDates).add(amount < 0 ? -1 : 1, 'd').toDate());
			}
			time.setDate(dayjs(time.selectedDates).add(amount, 'm').toDate());
		}
		validate();
	}));
	if (document.querySelector('.time-wrapper .f-am-pm')) document.querySelector('.time-wrapper .f-am-pm').addEventListener('click', validate);
	
	document.querySelector('.time-wrapper .reset-action').addEventListener('click', _ => {reset();validate()});

	document.querySelector('.date-wrapper .f-days').addEventListener('click', e => {if (e.target.classList.contains('f-day')) validate()});
	document.querySelectorAll('.time-wrapper input').forEach(i => {
		i.addEventListener('blur', validate);
		i.addEventListener('increment', validate);
		i.addEventListener('keyup', e => {if (e.which && (e.which === 38 || e.which === 40)) validate()});
	});

	document.getElementById('repeat').addEventListener('change', e => {if (!e.target.checked) validate()});
	validate();
}

async function modify(time, choice) {
	if (parent && parent.deleteTabFromDiv) parent.deleteTabFromDiv(getUrlParam('tabId'));
	var response = await editSnoozed(getUrlParam('tabId'), time, isInDupeMode);
	if (!response.edited && !response.duped) return;
	await displayPreviewAnimation(choice, time.format ? time.format('.HHmm') : '', response.duped ? 'Welcome to the clone zone' : 'Going back to sleep');
	if (parent && parent.closePopupModal) setTimeout(_ => parent.closePopupModal(), closeDelay);
}

async function snooze(time, choice) {
	if (snoozeInProgress || choice.classList.contains('disabled') || choice.classList.contains('always-disabled')) return;
	snoozeInProgress = true;
	try {
		time = ['weekend', 'monday', 'week', 'month'].includes(choice.id) ? await getTimeWithModifier(choice.id) : time;
		var response, target = document.querySelector('.target.active');
		if (!target || !['tab', 'window', 'selection', 'group'].includes(target.id)) return;

		if (document.getElementById('repeat').checked) {
			var data = {type: choice.getAttribute('data-repeat-id')}
			data.time = data.type === 'startup' ? [0, 0] : [time.hour(), time.minute()];
			if (data.type === 'daily') data.time = [dayjs().hour(), dayjs().minute()];
			if (data.type === 'weekends') data.weekly = [6];
			if (data.type === 'mondays') data.weekly = [1];
			if (data.type === 'weekly') data.weekly = [dayjs().day()];
			if (data.type === 'monthly') data.monthly = [dayjs().date()];
			if (data.type === 'custom') {
				var pickr = dayjs(document.getElementById('repeat-time')._flatpickr.selectedDates);
				data.time = [pickr.hour(), pickr.minute()];
				if (document.querySelector('.repeat-interval.active').getAttribute('data-type') === 'weekly') {
					data.weekly = Array.from(document.querySelectorAll('.day-choice span.active')).map(d => parseInt(d.getAttribute('data-value'))).sort(desc);
				}
				if (document.querySelector('.repeat-interval.active').getAttribute('data-type') === 'monthly') {
					data.monthly = document.getElementById('monthly')._flatpickr.selectedDates.map(d => dayjs(d).date()).sort(desc);
				}
			}
			if ((isInEditMode || isInDupeMode) && getUrlParam('tabId')) {
				if (parent && parent.deleteTabFromDiv) parent.deleteTabFromDiv(getUrlParam('tabId'));
				response = await editRecurringSnoozed(getUrlParam('tabId'), data, isInDupeMode);
				if (!response.edited && !response.duped) return;
				await displayPreviewAnimation(choice, time.format ? time.format('.HHmm') : '', response.duped ? 'Duplicating...' : 'Going back to sleep');
				if (parent && parent.closePopupModal) setTimeout(_ => parent.closePopupModal(), closeDelay);
				return;
			}
			response = await snoozeRecurring(target.id, data);
		} else if ((isInEditMode || isInDupeMode) && getUrlParam('tabId')) {
			await modify(time, choice);
			return;
		} else if (target.id === 'tab') {
			response = await snoozeTab(time);
		} else if (target.id === 'window') {
			response = await snoozeWindow(time);
		} else if (target.id === 'selection') {
			response = await snoozeWindow(time, true);
		}
		if (!hasCloseTarget(response)) return;
		await displayPreviewAnimation(choice, time.format ? time.format('.HHmm') : '', `Snoozing ${target.id}`);
		await scheduleCloseAfterSnooze(response, closeDelay);
	} finally {
		snoozeInProgress = false;
	}
}

async function displayPreviewAnimation(choice, time, text = 'Snoozing') {
	await sendRuntimeMessageSafely({poll: `${choice.id}${time}`});
	document.body.style.pointerEvents = 'none';
	choice.classList.add('focused');
	var preview = document.getElementById('preview');
	preview.classList.add('snoozed');
	preview.textContent = '';
	preview.appendChild(Object.assign(document.createElement('span'), {
		textContent: text,
		style: {
			transition: `color 400ms ease-in-out ${(closeDelay/2) - 250}ms`,
			color: '#000',
		}
	}));
	preview.style.transition = `background-position ${closeDelay - 100}ms linear`
	preview.style.backgroundImage = `linear-gradient(to right, ${getComputedStyle(choice).backgroundColor} 50%, ${getComputedStyle(preview).backgroundColor} 0)`
	preview.classList.add('animate');
}
async function savePopupOptions() {
	var o = await getOptions();
	o.popup = {
		weekend: document.querySelector('#weekend select').value,
		monday: document.querySelector('#monday select').value,
		week: document.querySelector('#week select').value,
		month: document.querySelector('#month select').value
	}
	await saveOptions(o);
}

// --- Habitica integration ---

var HABITICA_APP_ID = 'snooze-tab-habitica';
var habiticaTasks = [];
var habiticaTasksRevision = 0;
var habitTrackerInitialized = false;
var habitTrackerSaveQueue = Promise.resolve();
var pomoTaskCreateInFlight = false;

function getPomodoroTasks() {
	return habiticaTasks.slice();
}

async function initHabitica() {
	var o = await getOptions();
	var userId = o && o.habiticaUserId;
	var apiToken = o && o.habiticaApiToken;
	if (userId && apiToken) {
		setHabiticaNavigationState(true);
		showHabiticaTasksView();
		fetchHabiticaTasks(userId, apiToken);
	} else {
		setHabiticaNavigationState(false);
		showHabiticaForm();
	}
	document.getElementById('habitica-save-btn').addEventListener('click', onHabiticaSave);
	document.getElementById('habitica-disconnect-btn').addEventListener('click', onHabiticaDisconnect);
}

async function onHabiticaSave() {
	var userId = document.getElementById('habitica-user-id').value.trim();
	var apiToken = document.getElementById('habitica-api-token').value.trim();
	var errorEl = document.getElementById('habitica-error');
	errorEl.textContent = '';
	if (!userId || !apiToken) {
		errorEl.textContent = 'Both fields are required.';
		return;
	}
	document.getElementById('habitica-save-btn').disabled = true;
	document.getElementById('habitica-save-btn').textContent = 'Connecting...';
	var result = await fetchHabiticaTasksData(userId, apiToken);
	document.getElementById('habitica-save-btn').disabled = false;
	document.getElementById('habitica-save-btn').textContent = 'Save & Load Dailies';
	if (!result.ok) {
		errorEl.textContent = result.error || 'Failed to connect. Check your credentials.';
		return;
	}
	var o = await getOptions();
	o.habiticaUserId = userId;
	o.habiticaApiToken = apiToken;
	await saveOptions(o);
	setHabiticaNavigationState(true);
	showHabiticaTasksView();
	renderHabiticaTasks(result.tasks);
}

async function onHabiticaDisconnect() {
	var o = await getOptions();
	delete o.habiticaUserId;
	delete o.habiticaApiToken;
	await saveOptions(o);
	document.getElementById('habitica-user-id').value = '';
	document.getElementById('habitica-api-token').value = '';
	document.getElementById('habitica-error').textContent = '';
	habiticaTasks = [];
	habiticaTasksRevision++;
	setHabiticaNavigationState(false);
	if (habitTrackerInitialized) {
		document.getElementById('habits-calendar').innerHTML = '';
		document.getElementById('habits-status').textContent = 'Connect Habitica first to load the Pomodoro habits.';
	}
	showHabiticaForm();
}

function setHabiticaNavigationState(isConnected) {
	document.getElementById('habitica-tab-button').classList.toggle('hidden', isConnected);
	document.getElementById('habits-tab-button').classList.toggle('hidden', !isConnected);
	if (isConnected && document.getElementById('habitica-panel').classList.contains('active')) togglePopupTab('pomodoro-panel');
	if (!isConnected && document.getElementById('habits-panel').classList.contains('active')) togglePopupTab('habitica-panel');
}

async function fetchHabiticaTasks(userId, apiToken) {
	var listEl = document.getElementById('habitica-tasks-list');
	var requestedAtRevision = habiticaTasksRevision;
	listEl.innerHTML = '<div class="habitica-loading">Loading dailies...</div>';
	var result = await fetchHabiticaTasksData(userId, apiToken);
	if (requestedAtRevision !== habiticaTasksRevision) return;
	if (!result.ok) {
		listEl.innerHTML = `<div class="habitica-error-inline">${result.error || 'Failed to load dailies.'}</div>`;
		return;
	}
	renderHabiticaTasks(result.tasks);
}

async function fetchHabiticaTasksData(userId, apiToken) {
	try {
		var resp = await fetch('https://habitica.com/api/v3/tasks/user?type=dailys', {
			headers: {
				'x-api-user': userId,
				'x-api-key': apiToken,
				'x-client': userId + '-' + HABITICA_APP_ID
			}
		});
		if (resp.status === 401) return {ok: false, error: 'Invalid credentials.'};
		if (!resp.ok) return {ok: false, error: 'API error: ' + resp.status};
		var json = await resp.json();
		return {ok: true, tasks: json.data || []};
	} catch (e) {
		return {ok: false, error: 'Network error. Check your connection.'};
	}
}

function renderHabiticaTasks(tasks) {
	habiticaTasks = tasks.slice();
	habiticaTasksRevision++;
	var listEl = document.getElementById('habitica-tasks-list');
	var countEl = document.getElementById('habitica-tasks-count');
	var sorted = tasks.slice().sort((a, b) => {
		if (a.isDue !== b.isDue) return a.isDue === false ? 1 : -1;
		return (a.text || '').localeCompare(b.text || '');
	});
	countEl.textContent = tasks.length + (tasks.length === 1 ? ' daily' : ' dailies');
	if (!sorted.length) {
		listEl.innerHTML = '<div class="habitica-empty">No dailies found.</div>';
		return;
	}
	listEl.innerHTML = '';
	sorted.forEach(task => {
		var item = document.createElement('div');
		item.className = 'habitica-task-item habitica-task-' + task.type;
		item.setAttribute('data-task-id', task.id);
		item.title = 'Click to start Pomodoro';
		item.style.cursor = 'pointer';
		if (task.type === 'daily' && task.isDue === false) item.classList.add('habitica-task-done');
		var title = document.createElement('span');
		title.className = 'habitica-task-text';
		title.textContent = task.text;
		item.appendChild(title);
		if (task.notes) {
			var notes = document.createElement('span');
			notes.className = 'habitica-task-notes';
			notes.textContent = task.notes;
			item.appendChild(notes);
		}
		item.addEventListener('click', _ => selectPomodoroTask(task));
		listEl.appendChild(item);
	});
	initPomodoroBar();
	if (habitTrackerInitialized) renderHabitTracker();
}

async function selectPomodoroTask(task) {
	togglePopupTab('pomodoro-panel');
	await initPomoPanel();
	pomoPanel.taskId = task.id;
	pomoPanel.taskText = task.text || task.id;
	document.getElementById('pomo-selected-task').textContent = pomoPanel.taskText;
	await pomoPanelReset();
}

function showHabiticaForm() {
	document.getElementById('habitica-credentials-form').classList.remove('hidden');
	document.getElementById('habitica-tasks-view').classList.add('hidden');
}

// --- Weekly habit tracker (uses the same Habitica dailies as Pomodoro) ---

function habitTrackerDateKey(date) {
	var year = date.getFullYear();
	var month = String(date.getMonth() + 1).padStart(2, '0');
	var day = String(date.getDate()).padStart(2, '0');
	return `${year}-${month}-${day}`;
}

function habitTrackerWeek(firstDayOfWeek) {
	var today = new Date();
	today.setHours(0, 0, 0, 0);
	var weekStart = new Date(today);
	weekStart.setDate(today.getDate() - ((today.getDay() - firstDayOfWeek + 7) % 7));
	return Array.from({length: 7}, (_, index) => {
		var date = new Date(weekStart);
		date.setDate(weekStart.getDate() + index);
		return date;
	});
}

async function getHabitTrackerChecks() {
	var stored = await new Promise(resolve => chrome.storage.local.get('habitTrackerChecks', resolve));
	return stored.habitTrackerChecks || {};
}

async function saveHabitTrackerChecks(checks) {
	return new Promise(resolve => chrome.storage.local.set({habitTrackerChecks: checks}, resolve));
}

async function initHabitTracker() {
	if (!habitTrackerInitialized) {
		habitTrackerInitialized = true;
		document.getElementById('habits-refresh-btn').addEventListener('click', refreshHabitTracker);
	}
	if (!habiticaTasks.length) await refreshHabitTracker();
	else await renderHabitTracker();
}

async function refreshHabitTracker() {
	var status = document.getElementById('habits-status');
	var options = await getOptions();
	if (!options || !options.habiticaUserId || !options.habiticaApiToken) {
		status.textContent = 'Connect Habitica first to load the Pomodoro habits.';
		document.getElementById('habits-calendar').innerHTML = '';
		return;
	}
	status.textContent = 'Loading habits…';
	var requestedAtRevision = habiticaTasksRevision;
	var result = await fetchHabiticaTasksData(options.habiticaUserId, options.habiticaApiToken);
	if (requestedAtRevision !== habiticaTasksRevision) return;
	if (!result.ok) {
		status.textContent = result.error || 'Could not load habits.';
		return;
	}
	habiticaTasks = result.tasks;
	habiticaTasksRevision++;
	status.textContent = '';
	await renderHabitTracker();
}

async function renderHabitTracker() {
	var calendar = document.getElementById('habits-calendar');
	var status = document.getElementById('habits-status');
	var week = habitTrackerWeek(await getOptions('weekStart') || 0);
	var todayKey = habitTrackerDateKey(new Date());
	var checks = await getHabitTrackerChecks();
	var tasks = getPomodoroTasks().sort((a, b) => (a.text || '').localeCompare(b.text || ''));
	document.getElementById('habits-week-label').textContent = `${dayjs(week[0]).format('D MMM')} – ${dayjs(week[6]).format('D MMM YYYY')}`;
	if (!tasks.length) {
		calendar.innerHTML = '<div class="habits-empty">No Pomodoro habits found.</div>';
		return;
	}
	calendar.innerHTML = '';
	var grid = document.createElement('div');
	grid.className = 'habits-grid';
	var corner = document.createElement('div');
	corner.className = 'habits-grid-corner';
	corner.textContent = 'Habit';
	grid.appendChild(corner);
	week.forEach(date => {
		var head = document.createElement('div');
		head.className = 'habits-day' + (habitTrackerDateKey(date) === todayKey ? ' today' : '');
		head.innerHTML = `<span>${dayjs(date).format('dd')}</span><strong>${date.getDate()}</strong>`;
		grid.appendChild(head);
	});
	tasks.forEach(task => {
		var label = document.createElement('div');
		label.className = 'habits-task-name';
		label.textContent = task.text;
		label.title = task.text;
		grid.appendChild(label);
		week.forEach(date => {
			var dateKey = habitTrackerDateKey(date);
			var cell = document.createElement('label');
			cell.className = 'habits-check-cell';
			var input = document.createElement('input');
			input.type = 'checkbox';
			input.checked = !!(checks[dateKey] && checks[dateKey][task.id]) || (dateKey === todayKey && task.completed === true);
			input.disabled = dateKey !== todayKey;
			input.setAttribute('aria-label', `${task.text}, ${dayjs(date).format('dddd D MMMM')}`);
			input.addEventListener('change', _ => scoreHabitTrackerTask(task, dateKey, input));
			cell.appendChild(input);
			grid.appendChild(cell);
		});
	});
	calendar.appendChild(grid);
	status.textContent = 'Today posts directly to Habitica. Earlier days show completions recorded in this extension.';
}

async function scoreHabitTrackerTask(task, dateKey, input) {
	var desired = input.checked;
	input.disabled = true;
	var status = document.getElementById('habits-status');
	status.textContent = `Updating ${task.text}…`;
	var options = await getOptions();
	try {
		var response = await fetch(`https://habitica.com/api/v3/tasks/${encodeURIComponent(task.id)}/score/${desired ? 'up' : 'down'}`, {
			method: 'POST',
			headers: {
				'x-api-user': options.habiticaUserId,
				'x-api-key': options.habiticaApiToken,
				'x-client': options.habiticaUserId + '-' + HABITICA_APP_ID,
				'content-type': 'application/json'
			},
			body: '{}'
		});
		if (!response.ok) throw new Error('Habitica API error: ' + response.status);
		task.completed = desired;
		habitTrackerSaveQueue = habitTrackerSaveQueue.then(async _ => {
			var checks = await getHabitTrackerChecks();
			checks[dateKey] = checks[dateKey] || {};
			if (desired) checks[dateKey][task.id] = true;
			else delete checks[dateKey][task.id];
			await saveHabitTrackerChecks(checks);
		});
		await habitTrackerSaveQueue;
		status.textContent = `${task.text} ${desired ? 'completed' : 'reopened'} in Habitica.`;
	} catch (error) {
		input.checked = !desired;
		status.textContent = error.message || 'Could not update Habitica.';
	} finally {
		input.disabled = false;
	}
}

function showHabiticaTasksView() {
	document.getElementById('habitica-credentials-form').classList.add('hidden');
	document.getElementById('habitica-tasks-view').classList.remove('hidden');
}

// --- Clock ---

function startClock() {
	var el = document.getElementById('popup-clock');
	var tick = _ => { el.textContent = dayjs().format('HH:mm, ddd'); };
	tick();
	setInterval(tick, 1000);
}

// --- Pomodoro (inline bar in Habitica panel, kept for backward compat) ---

var pomodoroState = {taskId: null, taskText: '', seconds: 25 * 60, running: false, interval: null, iconMinutes: null};

function initPomodoroBar() {
	document.getElementById('pomodoro-start-btn').addEventListener('click', togglePomodoro);
	document.getElementById('pomodoro-reset-btn').addEventListener('click', resetPomodoro);
	document.getElementById('pomodoro-close-btn').addEventListener('click', closePomodoro);
}

function openPomodoro(taskId, taskText) {
	if (pomodoroState.taskId !== taskId) {
		resetPomodoro();
		pomodoroState.taskId = taskId;
		pomodoroState.taskText = taskText;
		pomodoroState.seconds = 25 * 60;
	}
	document.getElementById('pomodoro-task-label').textContent = taskText;
	document.getElementById('pomodoro-time').textContent = formatPomodoroTime(pomodoroState.seconds);
	document.getElementById('pomodoro-time').classList.remove('done');
	document.getElementById('pomodoro-bar').classList.remove('hidden');
	document.querySelectorAll('.habitica-task-item').forEach(el => el.classList.remove('pomodoro-active'));
	var activeItem = document.querySelector(`.habitica-task-item[data-task-id="${taskId}"]`);
	if (activeItem) activeItem.classList.add('pomodoro-active');
}

function togglePomodoro() {
	if (pomodoroState.running) {
		clearInterval(pomodoroState.interval);
		pomodoroState.running = false;
		document.getElementById('pomodoro-start-btn').textContent = '▶';
		updatePomodoroActionIcon(pomodoroState);
	} else {
		pomodoroState.running = true;
		document.getElementById('pomodoro-start-btn').textContent = '⏸';
		updatePomodoroActionIcon(pomodoroState);
		pomodoroState.interval = setInterval(_ => {
			pomodoroState.seconds--;
			document.getElementById('pomodoro-time').textContent = formatPomodoroTime(pomodoroState.seconds);
			if (pomodoroState.seconds <= 0) {
				clearInterval(pomodoroState.interval);
				pomodoroState.running = false;
				document.getElementById('pomodoro-start-btn').textContent = '▶';
				document.getElementById('pomodoro-time').textContent = 'Done!';
				document.getElementById('pomodoro-time').classList.add('done');
				updatePomodoroActionIcon(pomodoroState);
				chrome.notifications && chrome.notifications.create('pomodoro-done', {
					type: 'basic',
					iconUrl: chrome.runtime.getURL('icons/logo-128.png'),
					title: 'Pomodoro done!',
					message: pomodoroState.taskText
				});
			} else {
				updatePomodoroActionIcon(pomodoroState);
			}
		}, 1000);
	}
}

function resetPomodoro() {
	clearInterval(pomodoroState.interval);
	pomodoroState.running = false;
	pomodoroState.seconds = 25 * 60;
	pomodoroState.iconMinutes = null;
	document.getElementById('pomodoro-start-btn').textContent = '▶';
	document.getElementById('pomodoro-time').textContent = formatPomodoroTime(pomodoroState.seconds);
	document.getElementById('pomodoro-time').classList.remove('done');
	updatePomodoroActionIcon(pomodoroState);
}

function closePomodoro() {
	clearInterval(pomodoroState.interval);
	pomodoroState.running = false;
	pomodoroState.taskId = null;
	pomodoroState.iconMinutes = null;
	document.getElementById('pomodoro-bar').classList.add('hidden');
	document.querySelectorAll('.habitica-task-item').forEach(el => el.classList.remove('pomodoro-active'));
	updatePomodoroActionIcon(pomodoroState);
}

var formatPomodoroTime = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

function updatePomodoroActionIcon(state) {
	var minutesLeft = state.running ? Math.max(1, Math.ceil(state.seconds / 60)) : null;
	if (state.iconMinutes === minutesLeft) return;
	state.iconMinutes = minutesLeft;
	setPomodoroActionIcon(state.seconds, state.running);
}

// --- Pomodoro Panel (full tab) ---

var POMO_DURATION = 25 * 60;
var POMO_OPEN_TAB_DURATION = 24 * 60;
var pomoPanel = {
	taskId: null, taskText: '', seconds: POMO_DURATION,
	running: false, interval: null, initialized: false, iconMinutes: null,
	openTabOnFinish: false, finishTab: null, endsAt: null
};

async function getStoredPomodoroState() {
	var stored = await new Promise(resolve => chrome.storage.local.get('focusPomodoro', resolve));
	return stored.focusPomodoro || null;
}

async function saveStoredPomodoroState() {
	var state = {
		running: pomoPanel.running,
		endsAt: pomoPanel.running ? pomoPanel.endsAt : null,
		seconds: pomoPanel.seconds,
		taskId: pomoPanel.taskId,
		taskText: pomoPanel.taskText,
		openTabOnFinish: pomoPanel.openTabOnFinish,
		finishTab: pomoPanel.finishTab
	};
	return new Promise(resolve => chrome.storage.local.set({focusPomodoro: state}, resolve));
}

async function getPomoStats() {
	var p = await new Promise(r => chrome.storage.local.get('pomoStats', r));
	return p.pomoStats || {done: 0, failed: 0};
}
async function savePomoStats(s) {
	return new Promise(r => chrome.storage.local.set({pomoStats: s}, r));
}

async function initPomoPanel() {
	if (pomoPanel.initialized) return;
	pomoPanel.initialized = true;

	document.getElementById('pomo-start-btn').addEventListener('click', pomoPanelToggle);
	document.getElementById('pomo-reset-btn').addEventListener('click', pomoPanelReset);
	document.getElementById('pomo-open-tab-on-finish').addEventListener('change', async e => {
		pomoPanel.openTabOnFinish = e.target.checked;
		pomoPanel.finishTab = null;
		if (!pomoPanel.running) await pomoPanelReset();
	});
	document.getElementById('pomo-add-task-form').addEventListener('submit', addPomodoroHabiticaTask);

	document.getElementById('pomo-modal-done').addEventListener('click', _ => pomoPanelFinish('done'));
	document.getElementById('pomo-modal-fail').addEventListener('click', _ => pomoPanelFinish('failed'));
	document.getElementById('pomo-modal-relaunch').addEventListener('click', async _ => {
		document.getElementById('pomo-modal').classList.add('hidden');
		await pomoPanelReset();
		await pomoPanelToggle();
	});
	document.getElementById('pomo-modal-postpone').addEventListener('click', _ => {
		document.getElementById('pomo-modal').classList.add('hidden');
		pomoPanel.seconds = 5 * 60;
		pomoPanelUpdateDisplay();
		pomoPanelToggle();
	});

	var storedState = await getStoredPomodoroState();
	if (storedState) {
		pomoPanel.taskId = storedState.taskId || null;
		pomoPanel.taskText = storedState.taskText || '';
		pomoPanel.openTabOnFinish = !!storedState.openTabOnFinish;
		pomoPanel.finishTab = storedState.finishTab || null;
		pomoPanel.endsAt = Number(storedState.endsAt) || null;
		pomoPanel.running = isPomodoroRunning(storedState);
		pomoPanel.seconds = pomoPanel.running
			? Math.max(1, Math.ceil((pomoPanel.endsAt - Date.now()) / 1000))
			: Number(storedState.seconds) || getPomoPanelDuration();
		document.getElementById('pomo-selected-task').textContent = pomoPanel.taskText || '—';
		document.getElementById('pomo-open-tab-on-finish').checked = pomoPanel.openTabOnFinish;
	}
	await pomoPanelRefreshStats();
	populatePomoPanelTasks();
	if (pomoPanel.running) startPomoPanelTicker();
	else pomoPanelUpdateDisplay();
}

async function createHabiticaDaily(userId, apiToken, text) {
	try {
		var response = await fetch('https://habitica.com/api/v3/tasks/user', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'x-api-user': userId,
				'x-api-key': apiToken,
				'x-client': userId + '-' + HABITICA_APP_ID
			},
			body: JSON.stringify({text, type: 'daily'})
		});
		var payload = await response.json().catch(_ => ({}));
		if (response.status === 401) return {ok: false, error: 'Habitica credentials are invalid.'};
		if (!response.ok) return {ok: false, error: payload.message || `Habitica error: ${response.status}`};
		return {ok: true, task: payload.data};
	} catch (error) {
		return {ok: false, error: 'Could not reach Habitica. Check your connection.'};
	}
}

async function addPomodoroHabiticaTask(event) {
	event.preventDefault();
	var input = document.getElementById('pomo-new-task');
	var button = document.getElementById('pomo-add-task-btn');
	var status = document.getElementById('pomo-add-task-status');
	var text = input.value.trim();
	if (!text || pomoTaskCreateInFlight) return;
	pomoTaskCreateInFlight = true;
	button.disabled = true;
	try {
		var options = await getOptions();
		if (!options || !options.habiticaUserId || !options.habiticaApiToken) {
			status.textContent = 'Connect Habitica before adding a daily.';
			return;
		}
		status.textContent = 'Adding…';
		var result = await createHabiticaDaily(options.habiticaUserId, options.habiticaApiToken, text);
		if (!result.ok || !result.task) {
			status.textContent = result.error || 'Habitica did not return the new daily.';
			return;
		}
		habiticaTasks.push(result.task);
		habiticaTasks.sort((a, b) => (a.text || '').localeCompare(b.text || ''));
		habiticaTasksRevision++;
		input.value = '';
		status.textContent = 'Daily added.';
		populatePomoPanelTasks();
		if (habitTrackerInitialized) {
			document.getElementById('habits-status').textContent = '';
			await renderHabitTracker();
		}
		input.focus();
	} finally {
		pomoTaskCreateInFlight = false;
		button.disabled = false;
	}
}

async function pomoPanelFinish(result) {
	document.getElementById('pomo-modal').classList.add('hidden');
	var stats = await getPomoStats();
	stats[result] = (stats[result] || 0) + 1;
	await savePomoStats(stats);
	await pomoPanelRefreshStats();
	await pomoPanelReset();
}

async function pomoPanelRefreshStats() {
	var s = await getPomoStats();
	document.getElementById('pomo-stat-done').textContent = `🥫 ${s.done || 0}`;
	document.getElementById('pomo-stat-fail').textContent = `☠️ ${s.failed || 0}`;
}

function getPomoPanelDuration() {
	return pomoPanel.openTabOnFinish ? POMO_OPEN_TAB_DURATION : POMO_DURATION;
}

async function rememberPomoFinishTab() {
	if (!pomoPanel.openTabOnFinish || pomoPanel.finishTab) return;
	var tab = await getTabsInWindow(true);
	if (!tab || !tab.url || !isValid(tab)) return;
	pomoPanel.finishTab = {url: tab.url, title: tab.title || tab.url};
}

function openPomoFinishTab() {
	if (!pomoPanel.openTabOnFinish || !pomoPanel.finishTab || !pomoPanel.finishTab.url) return;
	chrome.tabs.create({url: pomoPanel.finishTab.url, active: true});
}

async function pomoPanelToggle() {
	if (pomoPanel.running) {
		clearInterval(pomoPanel.interval);
		pomoPanel.seconds = Math.max(1, Math.ceil((pomoPanel.endsAt - Date.now()) / 1000));
		pomoPanel.running = false;
		pomoPanel.endsAt = null;
		document.getElementById('pomo-start-btn').textContent = 'Start';
		document.getElementById('pomo-open-tab-on-finish').disabled = false;
		updatePomodoroActionIcon(pomoPanel);
		await saveStoredPomodoroState();
	} else {
		if (!pomoPanel.taskId) {
			document.getElementById('pomo-selected-task').style.color = '#DF4E76';
			document.getElementById('pomo-selected-task').textContent = 'Pick a task first!';
			return;
		}
		await rememberPomoFinishTab();
		pomoPanel.running = true;
		pomoPanel.endsAt = Date.now() + (pomoPanel.seconds * 1000);
		document.getElementById('pomo-start-btn').textContent = 'Pause';
		document.getElementById('pomo-open-tab-on-finish').disabled = true;
		updatePomodoroActionIcon(pomoPanel);
		await saveStoredPomodoroState();
		startPomoPanelTicker();
	}
}

function startPomoPanelTicker() {
	clearInterval(pomoPanel.interval);
	document.getElementById('pomo-start-btn').textContent = 'Pause';
	document.getElementById('pomo-open-tab-on-finish').disabled = true;
	var total = Math.max(1, getPomoPanelDuration());
	var tick = _ => {
		pomoPanel.seconds = Math.max(0, Math.ceil((pomoPanel.endsAt - Date.now()) / 1000));
		pomoPanelUpdateDisplay();
		document.getElementById('pomo-ring-fg').style.strokeDashoffset = 326.7 * (1 - (pomoPanel.seconds / total));
		if (pomoPanel.seconds <= 0) {
			clearInterval(pomoPanel.interval);
			pomoPanel.running = false;
			pomoPanel.endsAt = null;
			document.getElementById('pomo-start-btn').textContent = 'Start';
			updatePomodoroActionIcon(pomoPanel);
			saveStoredPomodoroState();
			pomoPanelOnFinish();
		} else updatePomodoroActionIcon(pomoPanel);
	};
	tick();
	pomoPanel.interval = setInterval(tick, 1000);
}

async function pomoPanelReset() {
	clearInterval(pomoPanel.interval);
	pomoPanel.running = false;
	pomoPanel.seconds = getPomoPanelDuration();
	pomoPanel.endsAt = null;
	pomoPanel.finishTab = null;
	pomoPanel.iconMinutes = null;
	document.getElementById('pomo-start-btn').textContent = 'Start';
	document.getElementById('pomo-open-tab-on-finish').disabled = false;
	document.getElementById('pomo-ring-fg').style.strokeDashoffset = 0;
	pomoPanelUpdateDisplay();
	updatePomodoroActionIcon(pomoPanel);
	await saveStoredPomodoroState();
}

function pomoPanelUpdateDisplay() {
	document.getElementById('pomo-time-display').textContent = formatPomodoroTime(pomoPanel.seconds);
}

function pomoPanelOnFinish() {
	openPomoFinishTab();
	try { new Audio(chrome.runtime.getURL('sounds/appointed.mp3')).play(); } catch(e) {
		// Audio is optional when the browser blocks autoplay.
	}
	chrome.notifications && chrome.notifications.create('pomo-panel-done', {
		type: 'basic',
		iconUrl: chrome.runtime.getURL('icons/logo-128.png'),
		title: '🍅 Pomodoro done!',
		message: pomoPanel.taskText
	});
	document.getElementById('pomo-modal-task').textContent = pomoPanel.taskText;
	document.getElementById('pomo-modal').classList.remove('hidden');
}

function populatePomoPanelTasks() {
	var listEl = document.getElementById('pomo-task-list');
	var tasks = getPomodoroTasks();
	if (!tasks.length) {
		listEl.innerHTML = '<div class="pomo-empty">No Habitica tasks loaded. Go to Habitica tab first.</div>';
		return;
	}
	listEl.innerHTML = '';
	tasks.forEach(task => {
		var id = task.id;
		var text = task.text || id;
		var type = task.type || '';

		var row = document.createElement('div');
		row.className = 'pomo-task-row';
		if (pomoPanel.taskId === id) row.classList.add('selected');

		var badge = document.createElement('span');
		badge.className = 'pomo-task-type-badge';
		badge.textContent = type;

		var label = document.createElement('span');
		label.textContent = text;

		row.append(badge, label);
		row.addEventListener('click', async _ => {
			pomoPanel.taskId = id;
			pomoPanel.taskText = text;
			document.querySelectorAll('.pomo-task-row').forEach(r => r.classList.remove('selected'));
			row.classList.add('selected');
			document.getElementById('pomo-selected-task').textContent = text;
			document.getElementById('pomo-selected-task').style.color = '';
			await pomoPanelReset();
		});
		listEl.appendChild(row);
	});
}

// --- Focus blocklist ---

async function getBlocklist() {
	var stored = await new Promise(resolve => chrome.storage.local.get('focusBlocklist', resolve));
	return Array.isArray(stored.focusBlocklist) ? stored.focusBlocklist : [];
}

async function saveBlocklist(blocklist) {
	return new Promise(resolve => chrome.storage.local.set({focusBlocklist: blocklist}, resolve));
}

async function initBlocklist() {
	document.getElementById('blocklist-add-btn').addEventListener('click', addCurrentSiteToBlocklist);
	await renderBlocklist();
}

async function addCurrentSiteToBlocklist() {
	var status = document.getElementById('blocklist-status');
	var tab = await getTabsInWindow(true);
	if (!tab || !isBlockableUrl(tab.url)) {
		status.textContent = 'This browser page cannot be blocked.';
		return;
	}
	var hostname = normalizeBlockedHostname(tab.url);
	var blocklist = await getBlocklist();
	if (blocklist.some(entry => entry.hostname === hostname)) {
		status.textContent = `${hostname} is already blocked.`;
		return;
	}
	blocklist.push({hostname, addedAt: Date.now()});
	blocklist.sort((a, b) => a.hostname.localeCompare(b.hostname));
	await saveBlocklist(blocklist);
	status.textContent = `${hostname} added.`;
	await renderBlocklist();
}

async function removeBlockedSite(hostname) {
	var blocklist = await getBlocklist();
	await saveBlocklist(blocklist.filter(entry => entry.hostname !== hostname));
	document.getElementById('blocklist-status').textContent = `${hostname} removed.`;
	await renderBlocklist();
}

async function renderBlocklist() {
	var list = document.getElementById('blocklist-list');
	var blocklist = await getBlocklist();
	list.innerHTML = '';
	if (!blocklist.length) {
		list.innerHTML = '<div class="blocklist-empty">No distractions blocked yet.</div>';
		return;
	}
	blocklist.forEach(entry => {
		var row = document.createElement('div');
		row.className = 'blocklist-item';
		var identity = document.createElement('div');
		identity.className = 'blocklist-identity';
		var favicon = document.createElement('img');
		favicon.className = 'blocklist-favicon';
		favicon.src = getFaviconUrl(`https://${entry.hostname}`);
		favicon.alt = '';
		var hostname = document.createElement('span');
		hostname.className = 'blocklist-hostname';
		hostname.textContent = entry.hostname;
		var remove = document.createElement('button');
		remove.className = 'blocklist-remove-btn';
		remove.type = 'button';
		remove.textContent = 'Remove';
		remove.setAttribute('aria-label', `Remove ${entry.hostname} from blocklist`);
		remove.addEventListener('click', _ => removeBlockedSite(entry.hostname));
		identity.append(favicon, hostname);
		row.append(identity, remove);
		list.appendChild(row);
	});
}

// --- Bookmarks ---

async function getBookmarks() {
	var p = await new Promise(r => chrome.storage.local.get('snoozeBookmarks', r));
	return (p && p.snoozeBookmarks) || [];
}

async function saveBookmarks(list) {
	return new Promise(r => chrome.storage.local.set({snoozeBookmarks: list}, r));
}

async function initBookmarks() {
	renderBookmarks();
	updateBookmarksHint();
	document.getElementById('bookmark-add-btn').addEventListener('click', async _ => {
		var bm = await getBookmarks();
		if (bm.length >= 10) {
			alert('You already have 10 bookmarks. Remove one first.');
			return;
		}
		var tab = await getTabsInWindow(true);
		if (!tab || !tab.url || !isValid(tab)) return;
		if (bm.some(b => b.url === tab.url)) return;
		bm.push({url: tab.url, title: tab.title || tab.url, favicon: tab.favIconUrl || ''});
		await saveBookmarks(bm);
		renderBookmarks();
		updateBookmarksHint();
	});
	document.addEventListener('keyup', onBookmarkShortcutKey);
}

async function openBookmarkAtIndex(index) {
	var bm = await getBookmarks();
	if (!bm[index] || !bm[index].url) return false;
	chrome.tabs.create({url: bm[index].url, active: true});
	setTimeout(_ => window.close(), 100);
	return true;
}

function onBookmarkShortcutKey(e) {
	if (!document.getElementById('bookmarks-panel').classList.contains('active')) return;
	if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.nodeName)) return;
	var index = -1;
	if (e.keyCode >= 49 && e.keyCode <= 57) index = e.keyCode - 49;
	if (e.keyCode === 48) index = 9;
	if (index < 0) return;
	e.preventDefault();
	openBookmarkAtIndex(index);
}

async function updateBookmarksHint() {
	var hint = document.getElementById('bookmarks-hint');
	if (!hint) return;
	var commands = await getKeyBindings();
	var bookmarkCommands = commands.filter(c => c.name && c.name.indexOf('bookmark-') === 0 && c.shortcut);
	if (bookmarkCommands.length) {
		hint.textContent = 'Global shortcuts: ' + bookmarkCommands.slice(0, 2).map(c => c.shortcut).join(', ') + (bookmarkCommands.length > 2 ? ', ...' : '');
		return;
	}
	hint.textContent = 'Press 1-9 or 0 in this panel. Configure global shortcuts in Dia extensions.';
}

async function renderBookmarks() {
	var list = document.getElementById('bookmarks-list');
	var bm = await getBookmarks();
	list.innerHTML = '';
	if (!bm.length) {
		list.innerHTML = '<div class="bookmarks-empty">No bookmarks yet. Add the current tab above.</div>';
		return;
	}
	bm.forEach((b, i) => {
		var item = document.createElement('div');
		item.className = 'bookmark-item';

		var num = document.createElement('span');
		num.className = 'bookmark-num';
		num.textContent = i === 9 ? '0' : String(i + 1);

		var favicon = document.createElement('img');
		favicon.className = 'bookmark-favicon';
		favicon.src = b.favicon || getFaviconUrl(b.url);
		favicon.onerror = _ => { favicon.src = '../icons/unknown.png'; };

		var title = document.createElement('span');
		title.className = 'bookmark-title';
		title.textContent = b.title;

		var url = document.createElement('span');
		url.className = 'bookmark-url';
		url.textContent = getHostname(b.url) || b.url;

		var remove = document.createElement('span');
		remove.className = 'bookmark-remove';
		remove.textContent = '×';
		remove.title = 'Remove';
		remove.addEventListener('click', async e => {
			e.stopPropagation();
			var updated = (await getBookmarks()).filter((_, j) => j !== i);
			await saveBookmarks(updated);
			renderBookmarks();
			updateBookmarksHint();
		});

		item.addEventListener('click', _ => openBookmarkAtIndex(i));

		item.append(num, favicon, title, url, remove);
		list.appendChild(item);
	});
}

window.onload = init
