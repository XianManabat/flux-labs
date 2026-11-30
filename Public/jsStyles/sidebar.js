// Public/jsStyles/sidebar.js
// One sidebar for every page. Only the highlight changes.
// Also fills the top bar name and photo on every page.
(function () {
    var ICONS = {
        dashboard: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
        readings: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
        notifications: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"/>',
        settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
        logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>'
    };

    // To add a page later, add one line here.
    var MENU = [
        { label: 'Dashboard',     href: '/private/dashboard.html',         icon: 'dashboard' },
        { label: 'Readings',      href: '/private/readings.html',          icon: 'readings' },
        { label: 'Notifications', href: '/private/notificationPage.html',  icon: 'notifications' }
    ];
    var GENERAL = [
        { label: 'Settings', href: '/private/settings.html', icon: 'settings' },
        { label: 'Logout',   href: '/logout',                icon: 'logout' }
    ];

    var current = location.pathname.split('/').pop() || 'index.html';

    function link(item) {
        var active = item.href.split('/').pop() === current ? ' class="active" aria-current="page"' : '';
        return '<a' + active + ' href="' + item.href + '">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
            ICONS[item.icon] + '</svg>' + item.label + '</a>';
    }

    var box = document.getElementById('sidebar');
    if (!box) return;

    box.innerHTML =
        '<a class="brand" href="/private/dashboard.html">' +
            '<svg viewBox="0 0 32 32" fill="none" aria-hidden="true">' +
                '<circle cx="16" cy="16" r="16" fill="#2e8b3a"/>' +
                '<path d="M6 18h5l3-8 5 14 3-9 2 3h4" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>' +
            '</svg>Flux Labs</a>' +
        '<nav class="nav">' +
            '<div class="nav-label">MENU</div>' + MENU.map(link).join('') +
            '<div class="nav-label">GENERAL</div>' + GENERAL.map(link).join('') +
        '</nav>';


    // =====================================================
    // PROFILE: top bar name and photo on every page
    // =====================================================

    var CACHE_KEY = 'fluxProfile';

    function apply(p) {
        var avatar = document.querySelector('.topbar .avatar');
        var nameEl = document.querySelector('.topbar .user strong');
        var name = (p && (p.nickname || p.username)) || 'User';

        if (nameEl) nameEl.textContent = name;

        if (avatar) {
            if (p && p.photo) {
                avatar.textContent = '';
                avatar.style.backgroundImage = 'url("' + p.photo + '")';
                avatar.style.backgroundSize = 'cover';
                avatar.style.backgroundPosition = 'center';
            } else {
                avatar.style.backgroundImage = '';
                avatar.textContent = name.charAt(0).toUpperCase();
            }
        }

        try {
            if (p) sessionStorage.setItem(CACHE_KEY, JSON.stringify(p));
        } catch (e) {}
    }

    async function load() {
        try {
            var res = await fetch('/api/profile', { cache: 'no-store' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            var profile = await res.json();
            apply(profile);
            return profile;
        } catch (err) {
            console.error('Profile load error:', err);
            return null;
        }
    }

    // Settings page calls FluxProfile.apply() after saving.
    window.FluxProfile = { apply: apply, load: load };

    window.addEventListener('DOMContentLoaded', function () {
        // Show the cached profile instantly to avoid a flash of "Operator".
        try {
            var cached = JSON.parse(sessionStorage.getItem(CACHE_KEY) || 'null');
            if (cached) apply(cached);
        } catch (e) {}

        load();
    });
})();

// Load the chatbot on every page
// Load the chatbot on every page
window.addEventListener('DOMContentLoaded', function () {
    var s = document.createElement('script');
    s.src = '/jsStyles/chatbot.js?v=3';
    document.body.appendChild(s);
});