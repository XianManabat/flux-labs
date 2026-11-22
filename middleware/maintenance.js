// middleware/maintenance.js
const path = require('path');

const OPEN_PATHS = ['/login', '/logout', '/login.html', '/maintenance.html'];
const OPEN_PREFIXES = ['/css/', '/images/', '/jsStyles/'];
const SETUP_PATHS = ['/admin-setup', '/admin-setup.html'];

function maintenanceGate( req , res , next ) {
    // Loaded here (not at the top of the file) so a circular require cannot leave it half-empty
    const { getMaintenance } = require('../models/adminpannel');

    const isOn = getMaintenance();
    const isAdmin = req.session.role === 'admin';
    const isDefaultAdmin = isAdmin && req.session.username === process.env.ADMIN_USER;
    const isOpen = OPEN_PATHS.includes(req.path)
        || OPEN_PREFIXES.some(prefix => req.path.startsWith(prefix));

    // Default admin must finish setup (choose own username/password) first
    if (isDefaultAdmin && !SETUP_PATHS.includes(req.path) && !isOpen) {
        return res.redirect('/admin-setup.html');
    }

    if (!isOn || isAdmin || isOpen) {
        return next();
    }
    res.status(503).sendFile(path.join(__dirname, '..', 'public', 'maintenance.html'));
}

module.exports = { maintenanceGate };
