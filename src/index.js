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
app.post('/api/device/readings', (req, res) => {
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

    // Save every reading in the request
    const insert = db.prepare(
        'INSERT INTO readings (device_id, sensor, value, unit) VALUES (?,?,?,?)');
    readings.forEach(r => insert.run(device_id, r.sensor, r.value, r.unit));

    res.json({ ok: true });
});

// 2) Unclaimed devices on the same network as the logged-in user.
//    "Same network" = same public IP, and the device reported in the last 10 minutes.
app.get('/api/devices/nearby', requireLogin, (req, res) => {
    const rows = db.prepare(`SELECT device_id, last_seen FROM devices
        WHERE owner_username IS NULL AND last_ip = ?
        AND last_seen > datetime('now', '-10 minutes')`).all(getIP(req));
    res.json(rows);
});

// 3) Claim a device. Works only if it is unclaimed AND on the user's network.
app.post('/api/devices/claim', requireLogin, (req, res) => {
    const result = db.prepare(`UPDATE devices SET owner_username = ?
        WHERE device_id = ? AND owner_username IS NULL AND last_ip = ?`)
      .run(req.session.username, req.body.device_id, getIP(req));

    res.json({ ok: result.changes === 1 });   // true if one row was updated
});

// 4) The logged-in user's own devices, with an online flag (seen in the last 30 s).
app.get('/api/devices', requireLogin, (req, res) => {
    const rows = db.prepare(`SELECT device_id, last_seen,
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

// do not tamper ------------------------------------------------------
app.listen(PORT, () =>{
    console.log(`Server running on port ${PORT}`);
});