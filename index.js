require('dotenv').config();
const app = express();
app.use(express.json());
const express = require('express');
const bycrypt = require('bcrypt');
const db = require('./db');
const jwt = require('jsonwebtoken');
const { authenticate, authorize } = require('./middleware/auth');








app.post('/users', authenticate, authorize(['MANAGER']), async (req, res) => {
    const { name, email, password, role } = req.body;

    if (!name || !email || !password || !role) return res.status(400).json({ error: 'Missing required fields' });

    db.get(`SELECT id FROM roles WHERE name = ?`, [role], async (err, roleRow) => {
        if (err || !roleRow) return res.status(400).json({ error: 'Invalid role specified' });

        try {
            const hashedPassword = await bycrypt.hash(password, 10);

            db.run(`INSERT INTO users (name, email, password, role_id) VALUES (?, ?, ?, ?)`, [name, email, hashedPassword, roleRow.id], function (err) {
                if (err) {
                    if (err.message.includes('UNIQUE constraint failed')) {
                        return res.status(400).json({ error: 'Email already exists' });
                    }
                    return res.status(500).json({ error: 'Database error' });
                }
                res.status(201).json({ id: this.lastID, message: 'User created successfully' });
            });
        }
        catch (hashError) {
            res.status(500).json({ error: 'Failed to hash password' });
        }
    });
});

app.post('/auth/login', (req, res) => {
    const { email, password } = req.body;

    db.get(`SELECT users.*, roles.name as role_name FROM users JOIN roles ON users.role_id = roles.id WHERE email = ?`, [email], async (err, user) => {
        if (err || !user) return res.status(401).json({ error: 'Invalid credentials' });

        const match = await bycrypt.compare(password, user.password);
        if (!match) return res.status(401).json({ error: 'Invalid credentials' });

        const token = jwt.sign({ id: user.id, role_name: user.role_name }, process.env.JWT_SECRET, { expiresIn: '24h' });
        res.json({ token });
    });
});

app.get('/users', authenticate, authorize(['MANAGER']), (req, res) => {
    const query = `SELECT users.id, users.name, users.email, users.created_at, roles.name as role FROM users JOIN roles ON users.role_id = roles.id`;

    db.all(query, [], (err, rows) => {
        if (err) return res.status(500).json({ error: 'Failed to fetch users' });
        res.json(rows);
    });
});


app.post('/tickets', authenticate, authorize(['USER', 'MANAGER']), (req, res) => {
    const { title, description, priority = 'MEDIUM' } = req.body;

    if (!title || title.length < 5) return res.status(400).json({ error: 'Title must be atleast 5 chars' });

    if (!description || description.length < 10) return res.status(400).json({ error: 'Description must be atleast 10 chars' });

    const query = `INSERT INTO tickets (title, description, priority, created_by) VALUES (?, ?, ?, ?)`;

    db.run(query, [title, description, priority, req.user.id], function (err) {
        if (err) return res.status(500).json({ error: err.message });
        res.status(201).json({ id: this.lastID, message: 'Ticket created' });
    });

});

app.get('/tickets', authenticate, (req, res) => {
    let query = `SELECT * FROM tickets`;
    let params = [];

    if (req.user.role_name === 'SUPPORT') {
        query += ` WHERE assigned_to = ?`;
        params.push(req.user.id);
    }
    else if (req.user.role_name === 'USER') {
        query += ` WHERE created_by = ?`;
        params.push(req.user.id);
    }

    db.all(query, params, (err, rows) => {
        if (err) return res.status(500).json({ error: 'Failed to fetch tickets' });
        res.json(rows);
    })
});

app.delete('/tickets/:id', authenticate, authorize(['MANAGER']), (req, res) => {
    const { id } = req.params;

    db.run(`DELETE FROM tickets WHERE id = ?`, [id], function (err) {
        if (err) return res.status(500).json({ error: 'Failed to delete ticket' });
        if (this.changes === 0) return res.status(404).json({ error: 'Ticket not found' });

        res.status(204).send();
    });
});


app.patch('/tickets/:id/status', authenticate, authorize(['SUPPORT', 'MANAGER']), (req, res) => {
    const { id } = req.params;
    const { status: newStatus } = req.body;

    const validFlow = ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'];

    if (!validFlow.includes(newStatus)) return res.status(400).json({ error: 'Invalid status enum' });

    db.get(`SELECT status FROM tickets WHERE id = ?`, [id], (err, ticket) => {
        if (err || !ticket) return res.status(404).json({ error: 'Ticket not found' });

        const oldIndex = validFlow.indexOf(ticket.status);
        const newIndex = validFlow.indexOf(newStatus);

        if (newIndex !== oldIndex + 1) return res.status(400).json({ error: `Invalid transition from ${ticket.status} to ${newStatus}` });

        db.serialize(() => {
            db.run(`UPDATE tickets SET status = ? WHERE id = ?`, [newStatus, id]);
            db.run(`INSERT INTO ticket_status_logs (ticket_id, old_status, new_status, changed_by) VALUES (?, ?, ?, ?)`, [id, ticket.status, newStatus, req.user.id], (err) => {
                if (err) return res.status(500).json({ error: 'Failed to update status' });
                res.json({ message: `Ticket status updated successfully` });
            });
        });
    });
});


app.patch('/tickets/:id/assign', authenticate, authorize(['MANAGER', 'SUPPORT']), (req, res) => {
    const { id } = req.params;
    const { assigned_to } = req.body;

    db.get(`SELECT roles.name FROM users JOIN roles ON users.role_id = roles.id WHERE users.id = ?`, [assigned_to], (err, targetUser) => {
        if (err || !targetUser) return res.status(404).json({ error: 'Target user not found' });

        if (targetUser.name === 'USER') return res.status(400).json({ error: 'Cannot assign tickets to standard users' });

        db.run(`UPDATE tickets SET assigned_to = ? WHERE id = ?`, [assigned_to, id], function (err) {
            if (err) return res.status(500).json({ error: 'Failed to assign ticket' });
            res.json({ message: 'Ticket assigned successfully' });
        });
    });
});



const checkTicketAccess = (user, ticketId) => {
    return new Promise((resolve, reject) => {
        db.get(`SELECT created_by, assigned_to FROM tickets WHERE id = ?`, [ticketId], (err, ticket) => {
            if (err || !ticket) return reject({ status: 404, message: 'Ticket not found' });
            if (user.role_name === 'MANAGER') return resolve(ticket);
            if (user.role_name === 'SUPPORT' && ticket.assigned_to === user.id) return resolve(ticket);
            if (user.role_name === 'USER' && ticket.created_by === user.id) return resolve(ticket);

            reject({ status: 403, message: 'Forbidden: No access to this ticket' });
        });
    });
}

app.post('/tickets/:id/comments', authenticate, async (req, res) => {
    const ticketId = req.params.id;
    const { comment } = req.body;

    if (!comment) return res.status(400).json({ error: 'Comment text is required' });

    try {
        await checkTicketAccess(req.user, ticketId);

        db.run(`INSERT INTO ticket_comments (ticket_id, user_id, comment) VALUES (?, ?, ?)`, [ticketId, req.user.id, comment], function (err) {
            if (err) return res.status(500).json({ error: 'Failed to add comment' });
            res.status(201).json({ id: this.lastID, message: 'Comment added successfully' });
        }
        );
    }
    catch (error) {
        res.status(error.status).json({ error: error.message });
    }


});


app.get('/tickets/:id/comments', authenticate, async (req, res) => {
    const ticketId = req.params.id;

    try{
        await checkTicketAccess(req.user, ticketId);

        db.all(`SELECT c.id, c.comment, c.created_at, u.name as author FROM ticket_comments c JOIN users u ON c.user_id = u.id WHERE c.ticket_id = ?`, [ticketId], (err, rows) => {
            if (err) return res.status(500).json({ error: 'Failed to fetch comments' });
            res.json(rows);
        });
    }
    catch (error) {
        res.status(error.status).json({ error: error.message });
    }
});


app.patch('/comments/:id', authenticate, (req, res) => {
    const {id} = req.params;
    const {comment} = req.body;

    if(!comment) return res.status(400).json({error: 'Comment text is required'});

    db.get(`SELECT user_id FROM ticket_comments WHERE id = ?`, [id], (err, row) => {
        if(err || !row) return res.status(404).json({error: 'Comment not found'});
        if(req.user.role_name !== 'MANAGER' && row.user_id !== req.user.id) return res.status(403).json({error: 'Forbidden: Cannot edit this comment'});

        db.run(`UPDATE ticket_comments SET comment = ? WHERE id = ?`, [comment, id], function(err){
            if(err) return res.status(500).json({error: 'Failed to update comment'});
            res.json({message: 'Comment updated successfully'});
        });
    });
});

app.delete('/comments/:id', authenticate, (req, res) => {
    const {id} = req.params;

    db.get(`SELECT user_id FROM ticket_comments WHERE id = ?`, [id], (err, row) => {
        if(err || !row) return res.status(404).json({error: 'Comment not found'});

        if(req.user.role_name !== 'MANAGER' && row.user_id !== req.user_id){
            return res.status(403).json({error : 'Forbidden : You can delete your own Comments'})
        }

        db.run(`DELETE FROM ticket_comments where id = ?`,[id],function(err){
            if(err) return res.status(500).json({error : 'Failed to delete comment'});
            res.status(204).send();
        });
    });
});



const PORT = process.env.PORT || 3000;


app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
