// wag gagalawin ----------------------------------------------
require('dotenv').config();
const express = require('express');
const path = require('path');
const { CreateUsers } = require('../models/usermodel');
const { findUsername } = require('../models/usermodel');
const { verifyPassword } = require('../models/usermodel');
const { changePassword } = require('../models/usermodel');
const { verifyCode } = require('../models/usermodel');
const { storedCode } = require('../models/usermodel');
const { editUsers } = require('../models/usermodel');
const { verificationCode } = require('../utils/mailer')
const { requireLogin } = require('../middleware/auth')
const session = require('express-session');
const db = require('../db/db');                      // NEW: database access for devices and readings
const app = express();
const PORT = process.env.PORT || 3000;
//----
function back( res, code, form) {
    res.redirect('/index.html?msg=' + code + '#' + form);
};

// NEW: get the visitor's public IP.
// Behind the Cloudflare tunnel, the real IP is in the cf-connecting-ip header.
function getIP(req) {
    return req.headers['cf-connecting-ip'] || req.ip;
}
// ----------------------------------------------
app.use(express.urlencoded({ extended: true }));
app.use(express.json());                             // NEW: lets Express read JSON bodies (ESP32 and fetch)
app.use(express.static(path.join(__dirname, '..' , 'public')));
app.use(session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false
}));
app.use('/private' , requireLogin , express.static(path.join(__dirname,'..','/private')));

// routes ----------------------------------------------

// Registration ----------------------------------------
app.post('/register', ( req , res ) => {
    const { username , email , phone_number , password } = req.body;

    if (username.length > 20) {
        return back( res , 'username_long' , 'register' );
    }

    const passwordRules = /^(?=.*[A-Z])(?=.*[0-9])(?=.*[!@#$%^&*-]).{5,15}$/;
    if (!passwordRules.test(password)) {
        return back( res , 'weak_password' , 'register' );
    }

    try {
        CreateUsers( username , email , phone_number , 'user' , password );
        return back( res , 'registered' , 'login' );
    } catch (err) {
        if (err.message.includes('users.username'))     return back( res , 'username_taken' , 'register' );
        if (err.message.includes('users.email'))        return back( res , 'email_taken' , 'register' );
        if (err.message.includes('users.phone_number')) return back( res , 'phone_taken' , 'register' );
        throw err;
    }
});
// Login / Logout --------------------------------------
app.post('/login', ( req , res ) => {
    const { username , password } = req.body;
    const isCorrect = verifyPassword( username , password );

    if (isCorrect) {
        req.session.username = username;
        res.redirect('./private/dashboard.html');
    } else {
         back( res , 'bad_login' , 'login' );
    }
});

app.get('/logout' , ( req , res) => {
    req.session.destroy(() => {
        res.redirect('/index.html');
    })
});

// Password reset --------------------------------------
app.post('/forgotPass' , (req , res) => {
    const { username } = req.body;
     const user = findUsername(username);
    const code = Math.floor(100000 + Math.random() * 900000);

    if (user) {
        storedCode( username , code );
        verificationCode( user.email , code );
    }
    back( res , 'code_sent' , 'forgot' );
});

app.post('/changePass', ( req , res ) => {
    const { username , code , newPassword } = req.body;
    const success = changePassword( username , code , newPassword);

    if (success) return back( res , 'pass_changed' , 'login' );
    back( res , 'pass_failed' , 'forgot' );
});

// Account settings ------------------------------------
app.post('/changeName', ( req , res) => {
    const { password , oldUsername , newUsername } = req.body;
    try {
        const changed = editUsers( password , oldUsername , newUsername );
        if (changed) return back( res , 'name_changed' , 'login' );
        back( res , 'name_failed' , 'changeName' );
    } catch (err) {
        if (err.message.includes('users.username')) return back( res , 'name_taken' , 'changeName' );
        throw err;
    }
});

// ================= NEW: IoT DEVICE ROUTES =================

// 1) ESP32 reports in. Registers the device automatically on first contact.
//    Expected body: { device_id, readings: [ { sensor, value, unit } ] }
//    Replies with { ok, mode, log_interval } so the ESP32 knows what to do.
app.post('/api/device/readings', (req, res) => {
    // DEBUG: remove after the 401 is fixed (it prints your key)
    console.log('got:', req.headers['x-api-key'], 'expected:', process.env.DEVICE_KEY);

    // Only devices that know the secret key can send data
    if (req.headers['x-api-key'] !== process.env.DEVICE_KEY) return res.sendStatus(401);

    const { device_id, readings } = req.body;
    if (!device_id || !Array.isArray(readings)) return res.sendStatus(400);

    // Create the device row, or update its IP and last_seen if it already exists
    db.prepare(`INSERT INTO devices (device_id, last_ip, last_seen)
                VALUES (?, ?, datetime('now'))
                ON CONFLICT(device_id) DO UPDATE SET
                last_ip = excluded.last_ip, last_seen = datetime('now')`)
      .run(device_id, getIP(req));

    // Save every reading in the request (empty array = heartbeat only)
    const insert = db.prepare(
        'INSERT INTO readings (device_id, sensor, value, unit) VALUES (?,?,?,?)');
    readings.forEach(r => insert.run(device_id, r.sensor, r.value, r.unit));

    // Tell the ESP32 its current mode
    const dev = db.prepare('SELECT mode FROM devices WHERE device_id = ?').get(device_id);
    res.json({ ok: true, mode: (dev && dev.mode) || 'AUTO', log_interval: 3 });
});

// 2) Unclaimed devices on the same network as the logged-in user.
//    "Same network" = same public IP, and the device reported in the last 10 minutes.
app.get('/api/devices/nearby', requireLogin, (req, res) => {
    const rows = db.prepare(`SELECT device_id, last_seen FROM devices
        WHERE owner_username IS NULL AND last_ip = ?
        AND last_seen > datetime('now', '-10 minutes')`).all(getIP(req));
    res.json(rows);
});

// 3) Claim a device. Used by the "Add device" button and by the manual IP form.
//    Body: { device_id }            -> button: device must be on the user's own network
//          { ip, device_id? }       -> manual: the typed IP is matched against the device's last IP
//    If only an IP is given, it must match exactly one recently seen unclaimed device.
app.post('/api/devices/claim', requireLogin, (req, res) => {
    const deviceId = String(req.body.device_id || '').trim();
    const ip = String(req.body.ip || '').trim() || getIP(req);

    let target = deviceId;
    if (!target) {
        const found = db.prepare(`SELECT device_id FROM devices
            WHERE owner_username IS NULL AND last_ip = ?
            AND last_seen > datetime('now', '-10 minutes')`).all(ip);

        if (found.length === 0) {
            return res.json({ ok: false, error: 'No unclaimed device has reported from that IP in the last 10 minutes.' });
        }
        if (found.length > 1) {
            return res.json({ ok: false, error: 'More than one device is on that IP. Enter the Device ID too.' });
        }
        target = found[0].device_id;
    }

    const result = db.prepare(`UPDATE devices SET owner_username = ?
        WHERE device_id = ? AND owner_username IS NULL AND last_ip = ?
        AND last_seen > datetime('now', '-10 minutes')`)
      .run(req.session.username, target, ip);

    if (result.changes !== 1) {
        return res.json({ ok: false, error: 'Device not found, already claimed, or not seen recently at that IP.' });
    }
    res.json({ ok: true });
});

// 4) The logged-in user's own devices, with an online flag (seen in the last 30 s).
//    Also returns the device mode and when it last changed.
app.get('/api/devices', requireLogin, (req, res) => {
    const rows = db.prepare(`SELECT device_id, last_seen, mode, mode_updated_at,
        last_seen > datetime('now', '-30 seconds') AS online
        FROM devices WHERE owner_username = ?`).all(req.session.username);
    res.json(rows);
});

// 5) Latest readings, only from devices owned by the logged-in user.
app.get('/api/readings', requireLogin, (req, res) => {
    const rows = db.prepare(`SELECT r.device_id, r.sensor, r.value, r.unit, r.created_at AS time
        FROM readings r JOIN devices d ON d.device_id = r.device_id
        WHERE d.owner_username = ? ORDER BY r.id DESC LIMIT 200`)
      .all(req.session.username);
    res.json(rows);
});

// 6) Change a device's mode. The WHERE clause includes owner_username,
//    so a user can only change devices that belong to them.
const MODES = ['AUTO', 'MAINTENANCE', 'SLEEP'];

app.post('/api/devices/mode', requireLogin, (req, res) => {
    const { device_id, mode } = req.body;
    if (!device_id || !MODES.includes(mode)) return res.sendStatus(400);

    const result = db.prepare(`UPDATE devices
        SET mode = ?, mode_updated_at = datetime('now')
        WHERE device_id = ? AND owner_username = ?`)
      .run(mode, device_id, req.session.username);

    // "Not found" and "not yours" give the same answer, so nothing leaks about other users' devices
    if (result.changes !== 1) return res.sendStatus(404);
    res.json({ ok: true, mode });
});

// do not tamper ------------------------------------------------------
app.listen(PORT, () =>{
    console.log(`Server running on port ${PORT}`);
});