// Public/jsStyles/chatbot.js
// Small rule-based chatbot. Answers from live data, can change device mode.
// Shows inline inside #fluxChatBox if that element exists, otherwise a floating button.
(function () {
    if (window.__fluxChat) return;
    window.__fluxChat = true;

    // Same thresholds as the dashboard
    var T = {
        temperature: { lowMin: 18, lowMax: 30, modMin: 15, modMax: 35, unit: '°C', label: 'Temperature' },
        humidity:    { lowMin: 30, lowMax: 70, modMin: 20, modMax: 80, unit: '%',  label: 'Humidity' },
        pm1:  { lowMax: 25, modMax: 50,  unit: 'µg/m³', label: 'PM1.0' },
        pm25: { lowMax: 35, modMax: 75,  unit: 'µg/m³', label: 'PM2.5' },
        pm10: { lowMax: 50, modMax: 150, unit: 'µg/m³', label: 'PM10' }
    };
    var KEYS = ['temperature', 'humidity', 'pm1', 'pm25', 'pm10'];
    var MODE_NAMES = { AUTO: 'Auto', MAINTENANCE: 'Maintenance', SLEEP: 'Sleep' };
    var TIPS = {
        temperature: 'Check room conditions and cooling.',
        humidity: 'Check moisture levels and ventilation.',
        pm1: 'Check for fine-particle sources and ventilate.',
        pm25: 'Check for smoke or dust and improve ventilation.',
        pm10: 'Check for dust and improve ventilation.'
    };

    var pending = null;   // mode waiting for confirmation

    // ---------- helpers ----------
    function keyFor(name) {
        var raw = String(name || '').toLowerCase();
        if (raw.includes('pm1.0') || raw.includes('pm1_0') || raw === 'pm1') return 'pm1';
        var s = raw.replace(/[\s_()-]/g, '');
        if (s.includes('temperature') || s === 'temp' || s === 'tempc') return 'temperature';
        if (s.includes('humidity') || s === 'rh') return 'humidity';
        if (s.includes('pm2.5') || s.includes('pm25')) return 'pm25';
        if (s.includes('pm10')) return 'pm10';
        if (s.includes('fan')) return 'fan';
        return null;
    }

    function statusOf(key, v) {
        var t = T[key];
        if (!t || !Number.isFinite(v)) return 'unknown';
        if (t.lowMin !== undefined) {
            if (v < t.modMin || v > t.modMax) return 'HIGH';
            if (v < t.lowMin || v > t.lowMax) return 'MODERATE';
            return 'LOW';
        }
        if (v <= t.lowMax) return 'LOW';
        if (v <= t.modMax) return 'MODERATE';
        return 'HIGH';
    }

    function isOnline(d) {
        return d && (d.online === true || Number(d.online) === 1);
    }

    function when(t) {
        if (!t) return 'unknown';
        var s = String(t).trim().replace(' ', 'T');
        if (!/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) s += 'Z';
        var d = new Date(s);
        return isNaN(d.getTime()) ? t : d.toLocaleString();
    }

    async function getData() {
        var res = await Promise.all([
            fetch('/api/devices', { cache: 'no-store' }),
            fetch('/api/readings', { cache: 'no-store' })
        ]);
        if (!res[0].ok || !res[1].ok) throw new Error('Could not reach the server.');
        var devices = await res[0].json();
        var readings = await res[1].json();
        var latest = {}, fan = null;
        readings.forEach(function (r) {
            var k = keyFor(r.sensor);
            if (!k) return;
            if (k === 'fan') { if (!fan) fan = r; return; }
            if (!latest[k]) latest[k] = r;
        });
        return { devices: devices, readings: readings, latest: latest, fan: fan };
    }

    function line(key, r) {
        var v = parseFloat(r.value);
        return T[key].label + ': ' + Math.round(v * 10) / 10 + ' ' + T[key].unit +
            ' (' + statusOf(key, v) + ')';
    }

    // ---------- answers ----------
    function helpText() {
        return 'I can help with:\n' +
            '• Readings: "temperature", "PM2.5", "all readings"\n' +
            '• "Any alerts?"\n' +
            '• "Is the device online?" / "What mode is it in?"\n' +
            '• "How is the fan?"\n' +
            '• Commands: "sleep the device", "wake up", "switch to maintenance", "set to auto"';
    }

    async function sendMode(mode, data) {
        var dev = data.devices.filter(isOnline)[0];
        if (!dev) return 'No device is online, so I can\'t change the mode.';
        var res = await fetch('/api/devices/mode', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ device_id: String(dev.device_id), mode: mode })
        });
        var j = {};
        try { j = await res.json(); } catch (e) {}
        if (!res.ok || j.ok === false) return 'Could not change mode: ' + (j.error || 'HTTP ' + res.status);
        return MODE_NAMES[mode] + ' mode saved for ' + dev.device_id + '. The device will pick it up on its next check.';
    }

    async function reply(text) {
        var q = text.toLowerCase().trim();
        var data = await getData();

        // Pending confirmation
        if (pending) {
            var mode = pending;
            pending = null;
            if (/^(y|yes|yep|yeah|ok|okay|sure|confirm|do it)\b/.test(q)) return sendMode(mode, data);
            return 'Cancelled. No change was made.';
        }

        // Commands
        var cmd = null;
        if (/\b(wake|wakeup)\b/.test(q) || /\bwake up\b/.test(q)) cmd = 'AUTO';
        else if (/(put|set|switch|change|go|turn|make|start|enter|activate)\b.*\bsleep\b/.test(q) || /^sleep( mode| the device| now)?$/.test(q)) cmd = 'SLEEP';
        else if (/(put|set|switch|change|go|turn|make|start|enter|activate)\b.*\bmaintenance\b/.test(q) || /^maintenance( mode)?$/.test(q)) cmd = 'MAINTENANCE';
        else if (/(put|set|switch|change|go|turn|make|start|enter|activate)\b.*\bauto\b/.test(q) || /^auto( mode)?$/.test(q)) cmd = 'AUTO';
        if (cmd) {
            if (!data.devices.filter(isOnline).length) return 'No device is online, so I can\'t change the mode.';
            pending = cmd;
            return 'Switch the device to ' + MODE_NAMES[cmd] + ' mode? Reply "yes" to confirm or "no" to cancel.';
        }

        // Greetings and help
        if (/^(hi|hello|hey|good (morning|afternoon|evening))\b/.test(q)) return 'Hello! Ask me about your readings, alerts or device status. Type "help" to see everything I can do.';
        if (/\b(help|what can you do|commands)\b/.test(q)) return helpText();
        if (/\b(thanks|thank you)\b/.test(q)) return 'You\'re welcome!';

        // Alerts
        if (/\b(alert|warning|problem|issue|recommend|advice|safe|ok\b|okay|status of readings)/.test(q)) {
            var found = [];
            KEYS.forEach(function (k) {
                var r = data.latest[k];
                if (!r) return;
                var s = statusOf(k, parseFloat(r.value));
                if (s === 'MODERATE' || s === 'HIGH') found.push('• ' + line(k, r) + '. ' + TIPS[k]);
            });
            if (!Object.keys(data.latest).length) return 'No readings yet, so there is nothing to check.';
            return found.length ? 'Active alerts:\n' + found.join('\n') : 'No alerts. All available readings are LOW.';
        }

        // Device status
        if (/\b(online|offline|connected|device status|is the device|last seen|updated)\b/.test(q)) {
            if (!data.devices.length) return 'No device has been added yet. Add one on the Readings page.';
            return data.devices.map(function (d) {
                return '• ' + d.device_id + ': ' + (isOnline(d) ? 'Online' : 'Offline') +
                    ', last seen ' + when(d.last_seen);
            }).join('\n');
        }

        // Mode
        if (/\bmode\b/.test(q) || /\bsleeping\b|\bawake\b|\basleep\b/.test(q)) {
            if (!data.devices.length) return 'No device has been added yet.';
            return data.devices.map(function (d) {
                var m = MODE_NAMES[String(d.mode || '').toUpperCase()] || d.mode || 'Unknown';
                return '• ' + d.device_id + ': ' + m + ' mode' +
                    (d.mode_updated_at ? ' (changed ' + when(d.mode_updated_at) + ')' : '');
            }).join('\n');
        }

        // Fan
        if (/\bfan\b/.test(q)) {
            if (!data.fan) return 'No fan reading yet.';
            var p = Math.round(parseFloat(data.fan.value));
            return p > 0 ? 'The fan is running at ' + p + '%.' : 'The fan is off.';
        }

        // Specific sensors
        var asked = [];
        if (/pm\s*2\.?5/.test(q)) asked.push('pm25');
        if (/pm\s*10\b/.test(q)) asked.push('pm10');
        if (/pm\s*1(\.0)?(?!\d|\.5)/.test(q) && !/pm\s*10/.test(q)) asked.push('pm1');
        if (/temp|hot|cold|warm/.test(q)) asked.push('temperature');
        if (/humid|moist|damp|dry/.test(q)) asked.push('humidity');
        if (asked.length) {
            return asked.map(function (k) {
                return data.latest[k] ? line(k, data.latest[k]) : T[k].label + ': no reading yet';
            }).join('\n');
        }

        // Everything
        if (/\b(all|reading|readings|sensor|sensors|air|quality|dust|particle|summary|overview|now|current|latest)\b/.test(q)) {
            var rows = KEYS.filter(function (k) { return data.latest[k]; })
                .map(function (k) { return '• ' + line(k, data.latest[k]); });
            if (!rows.length) return 'No readings yet.';
            if (data.fan) rows.push('• Fan: ' + Math.round(parseFloat(data.fan.value)) + '%');
            return 'Latest readings:\n' + rows.join('\n');
        }

        return 'Sorry, I didn\'t understand that. Try "all readings", "any alerts?" or "help".';
    }

    // Let the page's own text box use the chatbot
    window.fluxReply = reply;

    // ---------- UI ----------
    var style = document.createElement('style');
    style.textContent =
        '#fluxChat{position:fixed;right:20px;bottom:20px;z-index:9999;font-family:"Segoe UI",system-ui,sans-serif;}' +
        '#fluxChat .fc-fab{width:56px;height:56px;border:0;border-radius:50%;cursor:pointer;color:#fff;' +
            'background:linear-gradient(135deg,#2e8b3a,#14532d);box-shadow:0 8px 24px rgba(0,0,0,.3);display:grid;place-items:center;}' +
        '#fluxChat .fc-fab svg{width:26px;height:26px;}' +
        '#fluxChat .fc-panel{display:none;flex-direction:column;position:absolute;right:0;bottom:70px;' +
            'width:min(360px,calc(100vw - 40px));height:min(480px,calc(100vh - 120px));' +
            'background:var(--card,#fff);color:var(--ink,#10230f);border:1px solid var(--line,#e3eadf);' +
            'border-radius:20px;box-shadow:0 18px 50px rgba(0,0,0,.3);overflow:hidden;}' +
        '#fluxChat.open .fc-panel{display:flex;}' +
        '#fluxChat .fc-head{display:flex;align-items:center;justify-content:space-between;padding:.8rem 1rem;color:#fff;font-weight:600;' +
            'background:linear-gradient(135deg,#2e8b3a,#14532d);}' +
        '#fluxChat .fc-head button{background:none;border:0;color:#fff;font-size:1.3rem;cursor:pointer;line-height:1;}' +
        '#fluxChat .fc-msgs{flex:1;overflow-y:auto;padding:.8rem;display:flex;flex-direction:column;gap:.5rem;}' +
        '#fluxChat .fc-msg{max-width:85%;padding:.55rem .8rem;border-radius:14px;font-size:.86rem;line-height:1.4;white-space:pre-wrap;word-wrap:break-word;}' +
        '#fluxChat .fc-msg.bot{align-self:flex-start;background:var(--soft,#f3f7f1);border:1px solid var(--line,#e3eadf);}' +
        '#fluxChat .fc-msg.me{align-self:flex-end;color:#fff;background:#2e8b3a;}' +
        '#fluxChat .fc-chips{display:flex;gap:.4rem;flex-wrap:wrap;padding:0 .8rem .5rem;}' +
        '#fluxChat .fc-chips button{padding:.3rem .7rem;font:inherit;font-size:.76rem;cursor:pointer;color:var(--ink,#10230f);' +
            'background:var(--soft,#f3f7f1);border:1px solid var(--line,#e3eadf);border-radius:999px;}' +
        '#fluxChat .fc-form{display:flex;gap:.5rem;padding:.7rem;border-top:1px solid var(--line,#e3eadf);}' +
        '#fluxChat .fc-form input{flex:1;padding:.6rem .8rem;font:inherit;font-size:.86rem;color:var(--ink,#10230f);' +
            'background:var(--soft,#f3f7f1);border:1px solid var(--line,#e3eadf);border-radius:999px;}' +
        '#fluxChat .fc-form input:focus{outline:none;border-color:#2e8b3a;}' +
        '#fluxChat .fc-form button{padding:.5rem 1rem;font:inherit;font-size:.82rem;font-weight:600;color:#fff;' +
            'background:#14532d;border:0;border-radius:999px;cursor:pointer;}' +
        '#fluxChat.inline{position:static;z-index:auto;}' +
        '#fluxChat.inline .fc-fab,#fluxChat.inline .fc-close{display:none;}' +
        '#fluxChat.inline .fc-panel{position:static;width:100%;height:420px;box-shadow:none;}' +
        '@media print{#fluxChat{display:none!important;}}';
    document.head.appendChild(style);

    var root = document.createElement('div');
    root.id = 'fluxChat';
    root.innerHTML =
        '<div class="fc-panel" role="dialog" aria-label="Flux Labs assistant">' +
            '<div class="fc-head"><span>Flux Assistant</span><button type="button" class="fc-close" aria-label="Close chat">&times;</button></div>' +
            '<div class="fc-msgs" aria-live="polite"></div>' +
            '<div class="fc-chips"></div>' +
            '<form class="fc-form"><input type="text" maxlength="200" placeholder="Ask about your readings..." aria-label="Message"><button type="submit">Send</button></form>' +
        '</div>' +
        '<button type="button" class="fc-fab" aria-label="Open chat">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg></button>';

    // Floating button everywhere (the Notifications page has its own text box)
    document.body.appendChild(root);

    var msgs = root.querySelector('.fc-msgs');
    var input = root.querySelector('input');
    var chips = root.querySelector('.fc-chips');

    function add(text, who) {
        var el = document.createElement('div');
        el.className = 'fc-msg ' + who;
        el.textContent = text;
        msgs.appendChild(el);
        msgs.scrollTop = msgs.scrollHeight;
        return el;
    }

    async function ask(text) {
        text = text.trim();
        if (!text) return;
        add(text, 'me');
        var wait = add('...', 'bot');
        try {
            wait.textContent = await reply(text);
        } catch (e) {
            wait.textContent = 'Sorry, something went wrong: ' + e.message;
        }
        msgs.scrollTop = msgs.scrollHeight;
    }

    ['All readings', 'Any alerts?', 'Device status', 'Current mode', 'Help'].forEach(function (label) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.addEventListener('click', function () { ask(label); });
        chips.appendChild(b);
    });

    root.querySelector('.fc-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var v = input.value;
        input.value = '';
        ask(v);
    });

    function toggle(open) {
        root.classList.toggle('open', open);
        if (open) {
            if (!msgs.children.length) add('Hi! I\'m the Flux assistant. Ask about your readings, alerts or device, or type "help".', 'bot');
            input.focus();
        }
    }

    root.querySelector('.fc-fab').addEventListener('click', function () { toggle(!root.classList.contains('open')); });
    root.querySelector('.fc-close').addEventListener('click', function () { toggle(false); });
})();