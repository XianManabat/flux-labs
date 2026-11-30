
function requireLogin(req, res, next) {

    if (req.session && req.session.username) {
        return next();
    }

    // API requests should receive JSON, not an HTML redirect.
    if (req.path.startsWith('/api/')) {
        return res.status(401).json({
            ok: false,
            error: 'You are not logged in. Please log in again.'
        });
    }

    // Normal website pages keep the original redirect behavior.
    return res.redirect('/index.html');
}

module.exports = { requireLogin };
