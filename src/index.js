// wag gagalawin ----------------------------------------------
// wag gagalawin ----------------------------------------------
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
const app = express();
const PORT = process.env.PORT || 3000;
//----
function back( res, code, form) {
    res.redirect('/index.html?msg=' + code + '#' + form);
};
// ----------------------------------------------
app.use(express.urlencoded({ extended: true }));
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

// do not tamper ------------------------------------------------------
app.listen(PORT, () =>{
    console.log(`Server running on port ${PORT}`);
});