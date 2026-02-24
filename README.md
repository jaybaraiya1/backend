# Support Ticket Management System

A backend API for managing support tickets with user authentication, role-based access control, and ticket lifecycle management.

## What It Does

- Create and manage support tickets with title, description, and priority levels
- User authentication with JWT tokens and role-based access control
- Three user roles: MANAGER, USER, and SUPPORT with different permissions
- Track ticket status workflow: OPEN → IN_PROGRESS → RESOLVED → CLOSED
- Assign tickets to support staff
- Add comments to tickets with access control
- Manage user accounts (admin/manager only)

## How to Run

### Prerequisites
- Node.js installed
- npm or yarn

### Steps

1. Install dependencies:
```bash
npm install
```

2. Create a `.env` file in the root directory:
```env
JWT_SECRET=your-secret-key
PORT=3000
```

3. Start the server:
```bash
node index.js
```

The server will run on `http://localhost:3000`
