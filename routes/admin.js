const express = require('express');
const path = require('path');
const { requireAdmin } = require('../middleware/admin');
const { findUsername } = require('../models/usermodel');
const { getMaintenance , setMaintenance , listUsers , setUserRole , deleteUser } = require('../models/adminpannel');

const router = express.Router();

router.use(requireAdmin);
router.use(express.json());   // the panel talks to these routes with JSON

// The panel page itself (kept in views/, so the /private static folder cannot expose it)
router.get('/', ( req , res ) => {
    res.sendFile(path.join(__dirname, '..', 'views', 'admin.html'));
});

// Current state ---------------------------------------
router.get('/api/state', ( req , res ) => {
    res.json({ username: req.session.username , maintenance: getMaintenance() });
});

// Maintenance mode ------------------------------------
router.post('/api/maintenance', ( req , res ) => {
    const { enabled } = req.body;

    if (typeof enabled !== 'boolean') {
        return res.status(400).json({ error: 'enabled must be true or false' });
    }
    setMaintenance(enabled);
    res.json({ maintenance: getMaintenance() });
});

// Users -----------------------------------------------
router.get('/api/users', ( req , res ) => {
    res.json({ users: listUsers() });
});

router.post('/api/users/role', ( req , res ) => {
    const { username , role } = req.body;

    if (role !== 'user' && role !== 'admin') {
        return res.status(400).json({ error: 'Role must be user or admin' });
    }
    if (username === req.session.username) {
        return res.status(400).json({ error: 'You cannot change your own role' });
    }
    if (!findUsername(username)) {
        return res.status(404).json({ error: 'User not found' });
    }
    setUserRole( username , role );
    res.json({ username , role });
});

router.post('/api/users/delete', ( req , res ) => {
    const { username } = req.body;

    if (username === req.session.username) {
        return res.status(400).json({ error: 'You cannot delete your own account' });
    }
    if (!deleteUser(username)) {
        return res.status(404).json({ error: 'User not found' });
    }
    res.json({ deleted: username });
});

module.exports = router;