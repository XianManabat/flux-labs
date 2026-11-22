// middleware/admin.js
const { findUsername } = require('../models/usermodel');

function requireAdmin( req , res , next ) {
    const username = req.session && req.session.username;

    if (!username) {
        // Not logged in: send page requests to the login form, answer API calls with an error
        if (req.method === 'GET' && !req.originalUrl.startsWith('/admin/api')) {
            return res.redirect('/index.html#login');
        }
        return res.status(401).json({ error: 'Please log in again' });
    }

    // Check the database every time, so a demoted or deleted admin loses access immediately
    const user = findUsername(username);
    if (!user || user.role !== 'admin') {
        return res.status(403).json({ error: 'Admins only' });
    }
    next();
}

module.exports = { requireAdmin };