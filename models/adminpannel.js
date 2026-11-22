// models/adminpannel.js
const dbConnect = require('../db/db.js');
const Bycrypt = require('bcrypt');
const { CreateUsers , findUsername } = require('./usermodel');

// Settings that must survive a restart (maintenance mode lives here) ------
dbConnect.exec('CREATE TABLE IF NOT EXISTS settings ( key TEXT PRIMARY KEY , value TEXT NOT NULL )');

let maintenanceCache = null;

function getMaintenance() {
    if (maintenanceCache === null) {
        const row = dbConnect.prepare('SELECT value FROM settings WHERE key = ?').get('maintenance');
        // Until the admin panel is used, .env decides. After that, the panel decides.
        maintenanceCache = row ? row.value === 'true' : process.env.MAINTENANCE_MODE === 'true';
    }
    return maintenanceCache;
}

function setMaintenance( enabled ) {
    dbConnect.prepare('INSERT INTO settings ( key , value ) VALUES ( ? , ? ) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run('maintenance' , enabled ? 'true' : 'false');
    maintenanceCache = enabled;
}

// Default admin -----------------------------------------------------------
function seedDefaultAdmin() {
    const hasAdmin = dbConnect.prepare("SELECT 1 FROM users WHERE role = 'admin'").get();
    if (hasAdmin) {
        return;
    }
    CreateUsers( process.env.ADMIN_USER , 'admin@local' , '' , 'admin' , process.env.ADMIN_PASS );
}

function setupAdmin( oldUsername , newUsername , newPassword ) {
    if (findUsername(newUsername)) {
        return false;
    }
    const hash = Bycrypt.hashSync(newPassword , 10);
    dbConnect.prepare('UPDATE users SET username = ?, password_hash = ? WHERE username = ? AND role = ?')
        .run(newUsername , hash , oldUsername , 'admin');
    return true;
}

// User management ---------------------------------------------------------
function listUsers() {
    return dbConnect.prepare('SELECT username , email , phone_number , role FROM users ORDER BY username').all();
}

function setUserRole( username , role ) {
    const result = dbConnect.prepare('UPDATE users SET role = ? WHERE username = ?').run( role , username );
    return result.changes > 0;
}

function deleteUser( username ) {
    const result = dbConnect.prepare('DELETE FROM users WHERE username = ?').run( username );
    return result.changes > 0;
}

module.exports = {
    seedDefaultAdmin , setupAdmin ,
    getMaintenance , setMaintenance ,
    listUsers , setUserRole , deleteUser
};