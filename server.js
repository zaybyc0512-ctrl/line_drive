const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Serve static files from 'public'
app.use(express.static(path.join(__dirname, 'public')));

// Serve Three.js from node_modules
app.use('/build/three.module.js', express.static(path.join(__dirname, 'node_modules/three/build/three.module.js')));

// Game State
const players = {};
// Simple simple game state
// players: { [socketId]: { x, z, role, team } }

const minions = {};
let minionIdCounter = 0;
const MINION_SPEED = 0.3;

// Combat State
let projectiles = {};
let projIdCounter = 0;

const ROLES = {
    VALIS: { name: 'Valis', hp: 500, dmg: 40, speed: 0.8, range: 10, pSpeed: 0.6, pRadius: 1.0 },
    SYLPHY: { name: 'Sylphy', hp: 300, dmg: 30, speed: 1.0, range: 40, pSpeed: 1.5, pRadius: 0.5 },
    IGNIS: { name: 'Ignis', hp: 350, dmg: 50, speed: 0.7, range: 25, pSpeed: 0.9, pRadius: 0.8 }
};

const TEAMS = {
    RED: 'red',
    BLUE: 'blue'
};

io.on('connection', (socket) => {
    console.log('User connected:', socket.id);

    // Assign team based on count (simple balancing)
    const team = Object.keys(players).length % 2 === 0 ? TEAMS.BLUE : TEAMS.RED;

    // Default role (can be selected later, but for prototype assign one randomly or default)
    const roleKeys = Object.keys(ROLES);
    const roleKey = roleKeys[Math.floor(Math.random() * roleKeys.length)];
    const roleStats = ROLES[roleKey];

    players[socket.id] = {
        id: socket.id,
        x: 0,
        z: 0,
        role: roleStats.name,
        stats: roleStats, // Keep ref to base stats
        hp: roleStats.hp,
        maxHp: roleStats.hp,
        team: team,
        input: { x: 0, y: 0 },
        lastSkillTime: 0,
        dead: false
    };

    socket.emit('init', { id: socket.id, players: players, minions: minions }); // Update init signature
    socket.broadcast.emit('playerJoined', players[socket.id]);

    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);
        delete players[socket.id];
        io.emit('playerLeft', socket.id);
    });

    socket.on('playerInput', (input) => {
        if (players[socket.id]) {
            players[socket.id].input = input;
        }
    });

    socket.on('skill', (data) => {
        const p = players[socket.id];
        if (!p || p.dead) return;

        const now = Date.now();
        if (now - p.lastSkillTime < 1000) return; // 1s Cooldown
        p.lastSkillTime = now;

        // Determine direction
        let dx = 0;
        let dz = 0;
        const inputLen = Math.sqrt(p.input.x * p.input.x + p.input.y * p.input.y);

        if (inputLen > 0.1) {
            // Use movement direction
            dx = p.input.x / inputLen;
            dz = p.input.y / inputLen;
        } else {
            // Use default forward (base direction)
            dx = 0;
            dz = p.team === TEAMS.BLUE ? 1 : -1;
        }

        const roleStats = ROLES[p.role.toUpperCase()];
        if (!roleStats) return;

        const pid = `p_${now}_${projIdCounter++}`;
        projectiles[pid] = {
            id: pid,
            ownerId: p.id,
            team: p.team,
            x: p.x,
            z: p.z,
            vx: dx * roleStats.pSpeed,
            vz: dz * roleStats.pSpeed,
            dmg: roleStats.dmg,
            radius: roleStats.pRadius,
            maxDist: roleStats.range,
            distTraveled: 0,
            role: p.role // for visual style
        };

        // Notify visual effect as well
        io.emit('skillEffect', { ...data, sourceId: socket.id });
    });
});

// Minion Spawning (Every 15s)
setInterval(() => {
    // Spawn Blue (Z = -90 going to +)
    const blueOffsets = [-5, 0, 5];
    blueOffsets.forEach(offsetX => {
        const id = `m_${Date.now()}_${minionIdCounter++}`;
        minions[id] = {
            id: id,
            x: offsetX,
            z: -90,
            team: TEAMS.BLUE,
            hp: 30
        };
    });

    // Spawn Red (Z = 90 going to -)
    const redOffsets = [-5, 0, 5];
    redOffsets.forEach(offsetX => {
        const id = `m_${Date.now()}_${minionIdCounter++}`;
        minions[id] = {
            id: id,
            x: offsetX,
            z: 90,
            team: TEAMS.RED,
            hp: 30
        };
    });

    // Cleanup old IDs if needed to prevent overflow, but JS numbers are safe for prototype
}, 15000);

const TICK_RATE = 30;
setInterval(() => {
    // Basic movement logic
    for (const id in players) {
        const p = players[id];
        const speed = 0.5;

        if (p.input) {
            // Apply input to position
            p.x += p.input.x * speed;
            p.z += p.input.y * speed;

            // ★ここが重要：新しいマップに合わせた制限
            // X (Width): -15 to 15
            // Z (Length): -100 to 100
            p.x = Math.max(-15, Math.min(15, p.x));
            p.z = Math.max(-100, Math.min(100, p.z));
        }
    }

    // Minion Logic
    for (const id in minions) {
        const m = minions[id];
        if (m.team === TEAMS.BLUE) {
            m.z += MINION_SPEED;
            if (m.z > 90) delete minions[id]; // Reached enemy base
        } else {
            m.z -= MINION_SPEED;
            if (m.z < -90) delete minions[id]; // Reached enemy base
        }
    }

    // Projectile Logic
    for (const pid in projectiles) {
        const proj = projectiles[pid];

        // Move
        proj.x += proj.vx;
        proj.z += proj.vz;
        const step = Math.sqrt(proj.vx * proj.vx + proj.vz * proj.vz);
        proj.distTraveled += step;

        if (proj.distTraveled > proj.maxDist || proj.x < -20 || proj.x > 20 || proj.z < -110 || proj.z > 110) {
            delete projectiles[pid];
            continue;
        }

        // Collision Check (vs Players)
        let hit = false;
        for (const uid in players) {
            const vic = players[uid];
            if (vic.team !== proj.team && !vic.dead) {
                const dx = vic.x - proj.x;
                const dz = vic.z - proj.z;
                if (Math.sqrt(dx * dx + dz * dz) < (1.0 + proj.radius)) { // 1.0 is player radius approx
                    vic.hp -= proj.dmg;
                    hit = true;
                    if (vic.hp <= 0) {
                        vic.dead = true;
                        vic.hp = 0;
                        // Respawn Timer
                        setTimeout(() => {
                            if (players[uid]) { // Check if still connected
                                players[uid].dead = false;
                                players[uid].hp = players[uid].maxHp;
                                players[uid].x = 0;
                                players[uid].z = players[uid].team === TEAMS.BLUE ? -80 : 80;
                            }
                        }, 5000);
                    }
                    break;
                }
            }
        }

        if (hit) { delete projectiles[pid]; continue; }

        // Collision vs Minions
        for (const mid in minions) {
            const m = minions[mid];
            if (m.team !== proj.team) {
                const dx = m.x - proj.x;
                const dz = m.z - proj.z;
                if (Math.sqrt(dx * dx + dz * dz) < (0.8 + proj.radius)) {
                    m.hp -= proj.dmg;
                    hit = true;
                    if (m.hp <= 0) delete minions[mid];
                    break;
                }
            }
        }
        if (hit) { delete projectiles[pid]; }
    }

    io.emit('stateUpdate', { players, minions, projectiles });
}, 1000 / TICK_RATE);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});