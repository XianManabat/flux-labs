// ================= IMPORTS =================

require('dotenv').config();

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const session = require('express-session');

const {
    CreateUsers,
    findUsername,
    verifyPassword,
    changePassword,
    verifyCode,
    storedCode,
    editUsers
} = require('../models/usermodel');

const { verificationCode } = require('../utils/mailer');
const { requireLogin } = require('../middleware/auth');
const db = require('../db/db');

const app = express();
const PORT = process.env.PORT || 3000;


// ================= CONFIGURATION =================

const MODES = ['AUTO', 'MAINTENANCE', 'SLEEP'];

const DEVICE_KEY = process.env.DEVICE_KEY;

if (!DEVICE_KEY) {
    console.error('ERROR: DEVICE_KEY is missing from your environment variables.');
}

// Profile photos are stored next to the public and private folders.
const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const IMAGE_EXT = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp'
};

const upload = multer({
    storage: multer.diskStorage({
        destination: function (req, file, cb) {
            cb(null, UPLOAD_DIR);
        },
        filename: function (req, file, cb) {
            cb(null, crypto.randomBytes(16).toString('hex') + IMAGE_EXT[file.mimetype]);
        }
    }),
    limits: { fileSize: 2 * 1024 * 1024 },
    fileFilter: function (req, file, cb) {
        if (IMAGE_EXT[file.mimetype]) {
            return cb(null, true);
        }
        cb(new Error('Only JPG, PNG or WebP images are allowed.'));
    }
});

// Profile table (separate from users, created automatically).
db.exec(`
    CREATE TABLE IF NOT EXISTS user_profiles (
        username TEXT PRIMARY KEY,
        nickname TEXT,
        photo TEXT
    )
`);


// ================= HELPER FUNCTIONS =================

function back(res, code, form) {
    res.redirect('/index.html?msg=' + code + '#' + form);
}

// Get visitor's public IP.
// Cloudflare provides the real visitor IP through cf-connecting-ip.
function getIP(req) {
    return req.headers['cf-connecting-ip'] || req.ip;
}

// Authenticate ESP32 using its API key.
function authenticateDevice(req, res, next) {
    if (!DEVICE_KEY || req.headers['x-api-key'] !== DEVICE_KEY) {
        return res.status(401).json({
            ok: false,
            error: 'Unauthorized device'
        });
    }

    next();
}

function getProfile(username) {
    const row = db.prepare(`
        SELECT nickname, photo
        FROM user_profiles
        WHERE username = ?
    `).get(username) || {};

    return {
        username: username,
        nickname: row.nickname || '',
        photo: row.photo || ''
    };
}

// Delete an uploaded photo file from disk (ignores errors).
function removePhotoFile(url) {
    if (!url || !url.startsWith('/uploads/')) return;

    try {
        fs.unlinkSync(path.join(UPLOAD_DIR, path.basename(url)));
    } catch (err) {
        // File already gone, nothing to do.
    }
}


// ================= MIDDLEWARE =================

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false
}));


// ================= REGISTRATION =================

app.post('/register', (req, res) => {

    const { username, email, phone_number, password } = req.body;

    if (!username || !email || !password) {
        return back(res, 'register_failed', 'register');
    }

    if (username.length > 20) {
        return back(res, 'username_long', 'register');
    }

    const passwordRules = /^(?=.*[A-Z])(?=.*[0-9])(?=.*[!@#$%^&*-]).{5,15}$/;

    if (!passwordRules.test(password)) {
        return back(res, 'weak_password', 'register');
    }

    try {

        CreateUsers(
            username,
            email,
            phone_number,
            'user',
            password
        );

        return back(res, 'registered', 'login');

    } catch (err) {

        if (err.message.includes('users.username')) {
            return back(res, 'username_taken', 'register');
        }

        if (err.message.includes('users.email')) {
            return back(res, 'email_taken', 'register');
        }

        if (err.message.includes('users.phone_number')) {
            return back(res, 'phone_taken', 'register');
        }

        console.error('Registration error:', err);
        return back(res, 'register_failed', 'register');
    }
});


// ================= LOGIN =================

app.post('/login', (req, res) => {

    const { username, password } = req.body;

    const isCorrect = verifyPassword(username, password);

    if (isCorrect) {

        req.session.username = username;

        return res.redirect('./private/dashboard.html');

    }

    return back(res, 'bad_login', 'login');
});


// ================= LOGOUT =================

app.get('/logout', (req, res) => {

    req.session.destroy(() => {
        res.redirect('/index.html');
    });

});


// ================= PASSWORD RESET =================

app.post('/forgotPass', (req, res) => {

    const { username } = req.body;

    const user = findUsername(username);

    const code = Math.floor(100000 + Math.random() * 900000);

    if (user) {

        storedCode(username, code);

        verificationCode(user.email, code);

    }

    back(res, 'code_sent', 'forgot');
});


app.post('/changePass', (req, res) => {

    const { username, code, newPassword } = req.body;

    const success = changePassword(
        username,
        code,
        newPassword
    );

    if (success) {
        return back(res, 'pass_changed', 'login');
    }

    return back(res, 'pass_failed', 'forgot');
});


// ================= ACCOUNT SETTINGS =================

app.post('/changeName', (req, res) => {

    const { password, oldUsername, newUsername } = req.body;

    try {

        const changed = editUsers(
            password,
            oldUsername,
            newUsername
        );

        if (changed) {

            // Keep the nickname and photo with the renamed account.
            try {
                db.prepare(`
                    UPDATE user_profiles
                    SET username = ?
                    WHERE username = ?
                `).run(newUsername, oldUsername);
            } catch (profileErr) {
                console.error('Profile rename error:', profileErr);
            }

            return back(res, 'name_changed', 'login');
        }

        return back(res, 'name_failed', 'changeName');

    } catch (err) {

        if (err.message.includes('users.username')) {
            return back(res, 'name_taken', 'changeName');
        }

        console.error('Change username error:', err);
        return back(res, 'name_failed', 'changeName');
    }
});


// ======================================================
//                  PROFILE ROUTES
// ======================================================


// ================= GET PROFILE =================

app.get('/api/profile', requireLogin, (req, res) => {

    try {

        return res.json(getProfile(req.session.username));

    } catch (error) {

        console.error('Get profile error:', error);

        return res.status(500).json({
            ok: false,
            error: 'Could not load profile'
        });

    }

});


// ================= SAVE NICKNAME =================

app.post('/api/profile', requireLogin, (req, res) => {

    try {

        const nickname = String(req.body.nickname || '').trim();

        if (nickname.length > 30) {

            return res.status(400).json({
                ok: false,
                error: 'Nickname must be 30 characters or fewer.'
            });

        }

        db.prepare(`
            INSERT INTO user_profiles (username, nickname)
            VALUES (?, ?)
            ON CONFLICT(username) DO UPDATE SET
                nickname = excluded.nickname
        `).run(req.session.username, nickname);

        return res.json({
            ok: true,
            profile: getProfile(req.session.username)
        });

    } catch (error) {

        console.error('Save nickname error:', error);

        return res.status(500).json({
            ok: false,
            error: 'Could not save nickname'
        });

    }

});


// ================= UPLOAD PHOTO =================

app.post('/api/profile/photo', requireLogin, (req, res) => {

    upload.single('photo')(req, res, function (err) {

        if (err) {

            return res.status(400).json({
                ok: false,
                error: err.code === 'LIMIT_FILE_SIZE'
                    ? 'Photo must be 2 MB or smaller.'
                    : err.message
            });

        }

        if (!req.file) {

            return res.status(400).json({
                ok: false,
                error: 'No photo was uploaded.'
            });

        }

        try {

            const username = req.session.username;
            const oldPhoto = getProfile(username).photo;
            const photoUrl = '/uploads/' + req.file.filename;

            db.prepare(`
                INSERT INTO user_profiles (username, photo)
                VALUES (?, ?)
                ON CONFLICT(username) DO UPDATE SET
                    photo = excluded.photo
            `).run(username, photoUrl);

            removePhotoFile(oldPhoto);

            return res.json({
                ok: true,
                photo: photoUrl
            });

        } catch (error) {

            console.error('Upload photo error:', error);

            removePhotoFile('/uploads/' + req.file.filename);

            return res.status(500).json({
                ok: false,
                error: 'Could not save photo'
            });

        }

    });

});


// ================= REMOVE PHOTO =================

app.delete('/api/profile/photo', requireLogin, (req, res) => {

    try {

        const username = req.session.username;
        const oldPhoto = getProfile(username).photo;

        db.prepare(`
            UPDATE user_profiles
            SET photo = NULL
            WHERE username = ?
        `).run(username);

        removePhotoFile(oldPhoto);

        return res.json({ ok: true });

    } catch (error) {

        console.error('Remove photo error:', error);

        return res.status(500).json({
            ok: false,
            error: 'Could not remove photo'
        });

    }

});


// ======================================================
//                  ESP32 DEVICE ROUTES
// ======================================================


// ================= 1. ESP32 SENDS READINGS =================
//
// ESP32 sends:
// {
//     "device_id": "esp32-01",
//     "button_mode": "MAINTENANCE",   (only when a button was pressed)
//     "readings": [
//         { "sensor": "PM2.5", "value": 39, "unit": "ug/m3" }
//     ]
// }

app.post('/api/device/readings', authenticateDevice, (req, res) => {

    try {

        const { device_id, readings } = req.body;

        if (!device_id || !Array.isArray(readings)) {
            return res.status(400).json({
                ok: false,
                error: 'Invalid device ID or readings'
            });
        }

        // Register the device or update its heartbeat.
        db.prepare(`
            INSERT INTO devices (
                device_id,
                last_ip,
                last_seen
            )
            VALUES (?, ?, datetime('now'))

            ON CONFLICT(device_id) DO UPDATE SET
                last_ip = excluded.last_ip,
                last_seen = datetime('now')
        `).run(device_id, getIP(req));


        // Mode pressed on the device itself.
        const buttonMode = String(req.body.button_mode || '').trim().toUpperCase();

        if (MODES.includes(buttonMode)) {
            db.prepare(`
                UPDATE devices
                SET mode = ?, mode_updated_at = datetime('now')
                WHERE device_id = ?
            `).run(buttonMode, device_id);
        }


        // Save sensor readings.
        const insertReading = db.prepare(`
            INSERT INTO readings (
                device_id,
                sensor,
                value,
                unit
            )
            VALUES (?, ?, ?, ?)
        `);

        const saveReadings = db.transaction((items) => {

            items.forEach((r) => {

                if (
                    r.sensor !== undefined &&
                    r.value !== undefined &&
                    r.unit !== undefined
                ) {
                    insertReading.run(
                        device_id,
                        r.sensor,
                        r.value,
                        r.unit
                    );
                }

            });

        });

        saveReadings(readings);


        // Get the current device mode.
        const device = db.prepare(`
            SELECT mode
            FROM devices
            WHERE device_id = ?
        `).get(device_id);


        return res.json({
            ok: true,
            device_id: device_id,
            mode: device ? device.mode : 'AUTO',
            log_interval: 3
        });

    } catch (error) {

        console.error('Device readings error:', error);

        return res.status(500).json({
            ok: false,
            error: 'Could not save device readings'
        });

    }

});


// ================= 2. ESP32 CHECKS WEBSITE COMMAND =================
//
// ESP32 requests:
// GET /api/device/command?device_id=esp32-01
//
// Required header:
// x-api-key: YOUR_DEVICE_API_KEY

app.get('/api/device/command', authenticateDevice, (req, res) => {

    try {

        // Get device ID from URL.
        const deviceId = String(
            req.query.device_id || ''
        ).trim();

        if (!deviceId) {

            return res.status(400).json({
                ok: false,
                error: 'Missing device ID'
            });

        }


        // Update device heartbeat and IP.
        const updateDevice = db.prepare(`
            UPDATE devices
            SET
                last_seen = datetime('now'),
                last_ip = ?
            WHERE device_id = ?
        `);

        const result = updateDevice.run(
            getIP(req),
            deviceId
        );


        // Check if device exists.
        if (result.changes !== 1) {

            return res.status(404).json({
                ok: false,
                error: 'Device not found'
            });

        }


        // Get latest mode saved by the website.
        const device = db.prepare(`
            SELECT mode
            FROM devices
            WHERE device_id = ?
        `).get(deviceId);


        // Send the mode to ESP32.
        return res.json({
            ok: true,
            device_id: deviceId,
            mode: device.mode || 'AUTO',
            log_interval: 3
        });

    } catch (error) {

        console.error('Device command error:', error);

        return res.status(500).json({
            ok: false,
            error: 'Internal server error'
        });

    }

});


// ================= 3. FIND NEARBY DEVICES =================

app.get('/api/devices/nearby', requireLogin, (req, res) => {

    try {

        const rows = db.prepare(`
            SELECT
                device_id,
                last_seen
            FROM devices
            WHERE owner_username IS NULL
            AND last_ip = ?
            AND last_seen > datetime('now', '-10 minutes')
        `).all(getIP(req));

        return res.json(rows);

    } catch (error) {

        console.error('Nearby devices error:', error);

        return res.status(500).json({
            ok: false,
            error: 'Could not find nearby devices'
        });

    }

});


// ================= 4. CLAIM DEVICE =================

app.post('/api/devices/claim', requireLogin, (req, res) => {

    try {

        const deviceId = String(
            req.body.device_id || ''
        ).trim();

        const ip = String(
            req.body.ip || ''
        ).trim() || getIP(req);

        let target = deviceId;


        // If no device ID was provided, find by IP.
        if (!target) {

            const found = db.prepare(`
                SELECT device_id
                FROM devices
                WHERE owner_username IS NULL
                AND last_ip = ?
                AND last_seen > datetime('now', '-10 minutes')
            `).all(ip);


            if (found.length === 0) {

                return res.json({
                    ok: false,
                    error: 'No unclaimed device has reported from that IP in the last 10 minutes.'
                });

            }

            if (found.length > 1) {

                return res.json({
                    ok: false,
                    error: 'More than one device is on that IP. Enter the Device ID too.'
                });

            }

            target = found[0].device_id;

        }


        // Claim device for logged-in user.
        const result = db.prepare(`
            UPDATE devices
            SET owner_username = ?
            WHERE device_id = ?
            AND owner_username IS NULL
            AND last_ip = ?
            AND last_seen > datetime('now', '-10 minutes')
        `).run(
            req.session.username,
            target,
            ip
        );


        if (result.changes !== 1) {

            return res.json({
                ok: false,
                error: 'Device not found, already claimed, or not seen recently at that IP.'
            });

        }


        return res.json({
            ok: true
        });

    } catch (error) {

        console.error('Claim device error:', error);

        return res.status(500).json({
            ok: false,
            error: 'Could not claim device'
        });

    }

});


// ================= 5. GET USER DEVICES =================

app.get('/api/devices', requireLogin, (req, res) => {

    try {

        const rows = db.prepare(`
            SELECT
                device_id,
                last_seen,
                mode,
                mode_updated_at,
                last_seen > datetime('now', '-5 minutes') AS online
            FROM devices
            WHERE owner_username = ?
        `).all(req.session.username);

        return res.json(rows);

    } catch (error) {

        console.error('Get devices error:', error);

        return res.status(500).json({
            ok: false,
            error: 'Could not load devices'
        });

    }

});


// ================= 6. GET SENSOR READINGS =================

app.get('/api/readings', requireLogin, (req, res) => {

    try {

        const rows = db.prepare(`
            SELECT
                r.device_id,
                r.sensor,
                r.value,
                r.unit,
                r.created_at AS time
            FROM readings r
            JOIN devices d
                ON d.device_id = r.device_id
            WHERE d.owner_username = ?
            ORDER BY r.id DESC
            LIMIT 200
        `).all(req.session.username);

        return res.json(rows);

    } catch (error) {

        console.error('Get readings error:', error);

        return res.status(500).json({
            ok: false,
            error: 'Could not load readings'
        });

    }

});


// ================= 7. CHANGE DEVICE MODE =================
//
// Website sends:
// {
//     "device_id": "esp32-01",
//     "mode": "MAINTENANCE"
// }

app.post('/api/devices/mode', requireLogin, (req, res) => {

    try {

        const deviceId = String(
            req.body.device_id || ''
        ).trim();

        const mode = String(
            req.body.mode || ''
        ).trim().toUpperCase();


        if (!deviceId || !MODES.includes(mode)) {

            return res.status(400).json({
                ok: false,
                error: 'Invalid device ID or mode'
            });

        }


        // Only the device owner can change its mode.
        const result = db.prepare(`
            UPDATE devices
            SET
                mode = ?,
                mode_updated_at = datetime('now')
            WHERE device_id = ?
            AND owner_username = ?
        `).run(
            mode,
            deviceId,
            req.session.username
        );


        if (result.changes !== 1) {

            return res.status(404).json({
                ok: false,
                error: 'Device not found or does not belong to your account'
            });

        }


        return res.json({
            ok: true,
            device_id: deviceId,
            mode: mode
        });

    } catch (error) {

        console.error('Change device mode error:', error);

        return res.status(500).json({
            ok: false,
            error: 'Could not change device mode'
        });

    }

});


// ================= STATIC WEBSITE FILES =================

// Keep static files after the API routes.
app.use(
    express.static(path.join(__dirname, '..', 'public'))
);

app.use(
    '/private',
    requireLogin,
    express.static(path.join(__dirname, '..', 'private'))
);

// Profile photos, visible only to logged-in users.
app.use(
    '/uploads',
    requireLogin,
    express.static(UPLOAD_DIR)
);


// ================= START SERVER =================

app.listen(PORT, () => {

    console.log(`Server running on port ${PORT}`);

});