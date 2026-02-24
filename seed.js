const bcrypt = require('bcrypt');
const db = new sqlite3.Database('./helpdesk.db');
const sqlite3 = require('sqlite3').verbose();


async function seed() {
    const hashedPassword = await bcrypt.hash('admin123', 10);

    db.serialize(() => {
        db.run(`INSERT OR IGNORE INTO roles (id, name) VALUES (1, 'MANAGER'), (2, 'SUPPORT'), (3, 'USER')`);
        db.run(`INSERT OR IGNORE INTO users (name, email, password, role_id) VALUES ('Alice Manager', 'admin@helpdesk.com', ?, 1)`, [hashedPassword], (err) => {
            if (err) console.error(err);
            else console.log('Database seeded! You can now log in with admin@helpdesk.com / admin123');
        });
    });
}

seed();