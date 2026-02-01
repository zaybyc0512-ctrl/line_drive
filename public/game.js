import * as THREE from 'three';

// --- CONFIG ---
const ROLES = {
    VALIS: { name: 'Valis', color: 0x0000ff, size: 1.5, hp: 500 },
    SYLPHY: { name: 'Sylphy', color: 0x00ff00, size: 0.8, hp: 300 },
    IGNIS: { name: 'Ignis', color: 0xff0000, size: 1.0, hp: 350 }
};

// --- GLOBAL STATE ---
const socket = io();
let myId = null;
let players = {};
const playerMeshes = {}; // Map socketId -> THREE.Mesh
let minions = {};
const minionMeshes = {}; // Map minionId -> THREE.Mesh
let projectiles = {};
const projectileMeshes = {}; // Map projId -> THREE.Mesh

// --- THREE.JS SETUP ---
const container = document.getElementById('game-container');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x202020);

// Camera: Isometric-ish
const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 1000);
const CAMERA_OFFSET = new THREE.Vector3(30, 40, 30);
camera.position.copy(CAMERA_OFFSET); // Initial Pos
camera.lookAt(0, 0, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
container.appendChild(renderer.domElement);

// Lights
const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
scene.add(ambientLight);
const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
dirLight.position.set(10, 20, 10);
scene.add(dirLight);

// Environment (The Line)
// Width(X): 30, Height(Y): 1, Length(Z): 200
const floorGeo = new THREE.BoxGeometry(30, 1, 200);
const floorMat = new THREE.MeshLambertMaterial({ color: 0x444444 });
const floor = new THREE.Mesh(floorGeo, floorMat);
floor.position.y = -0.5;
scene.add(floor);

// Walls (Visual Boundaries)
const wallGeo = new THREE.BoxGeometry(1, 2, 200);
const wallMat = new THREE.MeshLambertMaterial({ color: 0x888888 });
const wallLeft = new THREE.Mesh(wallGeo, wallMat);
wallLeft.position.set(-16, 0.5, 0);
scene.add(wallLeft);

const wallRight = new THREE.Mesh(wallGeo, wallMat);
wallRight.position.set(16, 0.5, 0);
scene.add(wallRight);

// Cores (Victory conditions)
const coreGeo = new THREE.SphereGeometry(2, 16, 16);
const coreBlue = new THREE.Mesh(coreGeo, new THREE.MeshLambertMaterial({ color: 0x0000ff }));
coreBlue.position.set(0, 1, -90); // Far side (Negative Z)
scene.add(coreBlue);
const coreRed = new THREE.Mesh(coreGeo, new THREE.MeshLambertMaterial({ color: 0xff0000 }));
coreRed.position.set(0, 1, 90); // Near side (Positive Z)
scene.add(coreRed);


// --- INPUT HANDLING ---
const input = { x: 0, y: 0 };
const keys = { w: false, a: false, s: false, d: false };

window.addEventListener('keydown', (e) => {
    switch (e.key.toLowerCase()) {
        case 'w': keys.w = true; break;
        case 'a': keys.a = true; break;
        case 's': keys.s = true; break;
        case 'd': keys.d = true; break;
        case ' ': sendSkill(); break; // Space for skill
    }
    updateInput();
});

window.addEventListener('keyup', (e) => {
    switch (e.key.toLowerCase()) {
        case 'w': keys.w = false; break;
        case 'a': keys.a = false; break;
        case 's': keys.s = false; break;
        case 'd': keys.d = false; break;
    }
    updateInput();
});

function updateInput() {
    input.x = (keys.d ? 1 : 0) - (keys.a ? 1 : 0);
    input.y = (keys.s ? 1 : 0) - (keys.w ? 1 : 0);

    // Send input to server
    socket.emit('playerInput', input);
}

// Mobile Controls
const joystickArea = document.getElementById('joystick-area');
const joystickKnob = document.getElementById('joystick-knob');
let touchId = null;
let joystickCenter = { x: 0, y: 0 };

joystickArea.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const touch = e.changedTouches[0];
    touchId = touch.identifier;
    const rect = joystickArea.getBoundingClientRect();
    joystickCenter = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    moveJoystick(touch);
}, { passive: false });

joystickArea.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === touchId) {
            moveJoystick(e.changedTouches[i]);
            break;
        }
    }
}, { passive: false });

joystickArea.addEventListener('touchend', (e) => {
    e.preventDefault();
    touchId = null;
    joystickKnob.style.transform = `translate(-50%, -50%)`;
    input.x = 0;
    input.y = 0;
    socket.emit('playerInput', input);
});

function moveJoystick(touch) {
    const dx = touch.clientX - joystickCenter.x;
    const dy = touch.clientY - joystickCenter.y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    const maxDist = 35; // Radius constraint

    let moveX = dx;
    let moveY = dy;

    if (distance > maxDist) {
        moveX = (dx / distance) * maxDist;
        moveY = (dy / distance) * maxDist;
    }

    joystickKnob.style.transform = `translate(calc(-50% + ${moveX}px), calc(-50% + ${moveY}px))`;

    // Normalize input
    input.x = dx / maxDist;
    input.y = dy / maxDist;
    // Clamp
    input.x = Math.max(-1, Math.min(1, input.x));
    input.y = Math.max(-1, Math.min(1, input.y));

    socket.emit('playerInput', input);
}

// Buttons
document.getElementById('btn-skill').addEventListener('touchstart', (e) => {
    e.preventDefault();
    sendSkill();
});
document.getElementById('btn-skill').addEventListener('mousedown', (e) => { // PC fallback click
    sendSkill();
});


// --- GAME LOGIC ---
function createPlayerMesh(pData) {
    const roleConfig = ROLES[pData.role.toUpperCase()] || ROLES.VALIS;
    const geo = new THREE.BoxGeometry(1, roleConfig.size, 1);
    const mat = new THREE.MeshLambertMaterial({ color: roleConfig.color });
    const mesh = new THREE.Mesh(geo, mat);

    // Add a simple indicator for team
    const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.8, 1, 32),
        new THREE.MeshBasicMaterial({ color: pData.team === 'red' ? 0xff0000 : 0x0000ff, side: THREE.DoubleSide })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = -roleConfig.size / 2 + 0.1;
    mesh.add(ring);

    // HP Bar Container
    const barContainer = new THREE.Object3D();
    barContainer.position.y = roleConfig.size / 2 + 0.5;

    // Background
    const bgGeo = new THREE.PlaneGeometry(1, 0.2);
    const bgMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const bg = new THREE.Mesh(bgGeo, bgMat);
    barContainer.add(bg);

    // Foreground
    const fgGeo = new THREE.PlaneGeometry(1, 0.2);
    // Align left so scaling works from left
    fgGeo.translate(0.5, 0, 0);
    const fgMat = new THREE.MeshBasicMaterial({ color: 0x00ff00 });
    const fg = new THREE.Mesh(fgGeo, fgMat);
    fg.position.x = -0.5; // Offset to start at left
    fg.name = 'hpBar';
    barContainer.add(fg);

    // Billboard effect
    // Ideally we update rotation in render loop. For now let's just rotate X 45deg
    barContainer.rotation.x = -Math.PI / 4;

    mesh.add(barContainer);
    mesh.userData = { bar: fg };

    scene.add(mesh);
    return mesh;
}

function createMinionMesh(mData) {
    const geo = new THREE.BoxGeometry(0.8, 0.8, 0.8);
    // Lighter colors for minions: Blue=0x4444ff, Red=0xff4444
    const color = mData.team === 'blue' ? 0x4444ff : 0xff4444;
    const mat = new THREE.MeshLambertMaterial({ color: color });
    const mesh = new THREE.Mesh(geo, mat);

    // Simple Minion HP (Tiny bar)
    const bar = new THREE.Mesh(
        new THREE.PlaneGeometry(0.8, 0.1),
        new THREE.MeshBasicMaterial({ color: 0x00ff00 })
    );
    bar.position.y = 0.6;
    bar.rotation.x = -Math.PI / 4;
    mesh.add(bar);

    mesh.userData = { bar: bar };

    scene.add(mesh);
    return mesh;
}

function createProjectileMesh(proj) {
    const geo = new THREE.SphereGeometry(proj.radius || 0.5);
    let color = 0xffff00;
    if (proj.role === 'Sylphy') color = 0x00ff00;
    else if (proj.role === 'Ignis') color = 0xff0000;
    else if (proj.role === 'Valis') color = 0x0000ff;

    const mat = new THREE.MeshBasicMaterial({ color: color });
    const mesh = new THREE.Mesh(geo, mat);
    scene.add(mesh);
    return mesh;
}

function sendSkill() {
    socket.emit('skill', { type: 'primary' });
    console.log("Skill used");
}

// --- SOCKET EVENTS ---
socket.on('init', (data) => {
    myId = data.id;
    players = data.players;

    // Update local UI
    const myPlayer = players[myId];
    if (myPlayer) {
        document.getElementById('player-role').innerText = `Role: ${myPlayer.role}`;
    }

    // Create meshes
    for (const id in players) {
        playerMeshes[id] = createPlayerMesh(players[id]);
    }
});

socket.on('playerJoined', (pData) => {
    players[pData.id] = pData;
    playerMeshes[pData.id] = createPlayerMesh(pData);
});

socket.on('playerLeft', (id) => {
    if (playerMeshes[id]) {
        scene.remove(playerMeshes[id]);
        delete playerMeshes[id];
    }
    delete players[id];
});

socket.on('stateUpdate', (data) => {
    // Handle players
    const serverPlayers = data.players || {}; // Fallback if old format
    // If data comes in old format (just players object), handle gracefully
    // But we are sending { players, minions } now.

    // Compatibility check (in case server restart lag/mismatch)
    const pData = data.players ? data.players : (data.minions ? data.players : data);
    const mData = data.minions || {};

    // Sync Players
    for (const id in pData) {
        if (players[id]) {
            players[id].x = pData[id].x;
            players[id].z = pData[id].z;
            players[id].hp = pData[id].hp;
            players[id].maxHp = pData[id].maxHp;
            players[id].dead = pData[id].dead;

            if (playerMeshes[id]) {
                const mesh = playerMeshes[id];
                if (players[id].dead) {
                    mesh.visible = false;
                } else {
                    mesh.visible = true;
                    mesh.position.x = players[id].x;
                    mesh.position.z = players[id].z;
                    // Update HP
                    if (mesh.userData.bar && players[id].maxHp) {
                        const pct = Math.max(0, players[id].hp / players[id].maxHp);
                        mesh.userData.bar.scale.x = pct;
                    }
                }
            }
        }
    }

    // Sync Minions
    // 1. Update or Create
    for (const id in mData) {
        if (!minionMeshes[id]) {
            minionMeshes[id] = createMinionMesh(mData[id]);
        }
        const mesh = minionMeshes[id];
        mesh.position.set(mData[id].x, 0.4, mData[id].z);
        if (mesh.userData.bar) {
            const pct = Math.max(0, mData[id].hp / 30); // 30 is base HP in server
            mesh.userData.bar.scale.x = pct;
        }
    }
    // 2. Remove missing
    for (const id in minionMeshes) {
        if (!mData[id]) {
            scene.remove(minionMeshes[id]);
            delete minionMeshes[id];
        }
    }

    // Sync Projectiles
    const projData = data.projectiles || {};
    for (const id in projData) {
        if (!projectileMeshes[id]) {
            projectileMeshes[id] = createProjectileMesh(projData[id]);
        }
        projectileMeshes[id].position.set(projData[id].x, 1, projData[id].z);
    }
    for (const id in projectileMeshes) {
        if (!projData[id]) {
            scene.remove(projectileMeshes[id]);
            delete projectileMeshes[id];
        }
    }

    // Follow camera if me
    if (myId && playerMeshes[myId]) {
        // Isometric Follow
        const targetPos = playerMeshes[myId].position.clone();
        camera.position.copy(targetPos).add(CAMERA_OFFSET);
        camera.lookAt(targetPos);
    }
});

socket.on('skillEffect', (data) => {
    // Visual effect for skill
    const source = playerMeshes[data.sourceId];
    if (source) {
        // Simple particle or flash
        const flashGeo = new THREE.SphereGeometry(0.5);
        const flashMat = new THREE.MeshBasicMaterial({ color: 0xffff00 });
        const flash = new THREE.Mesh(flashGeo, flashMat);
        flash.position.copy(source.position);
        scene.add(flash);

        // Remove after a bit
        setTimeout(() => {
            scene.remove(flash);
        }, 300);
    }
});

// --- RENDER LOOP ---
function animate() {
    requestAnimationFrame(animate);
    renderer.render(scene, camera);
}
animate();

// Resize
window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});
