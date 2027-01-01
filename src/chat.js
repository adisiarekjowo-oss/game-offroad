import { keys, state } from './state.js';
import { isPhone } from './scene.js';

const OPEN_KEY = 'offroad-chat-open';
const MAX_LINES = 60;
const PEEK_MS = 6000;
const box = document.getElementById('chat');
const toggle = document.getElementById('chat-toggle');
const badge = document.getElementById('chat-unread');
const peek = document.getElementById('chat-peek');
const list = document.getElementById('chat-messages');
const form = document.getElementById('chat-form');
const input = document.getElementById('chat-input');
let socket = null;
let unread = 0;
let peekTimer = 0;
let sending = false;

function readOpen() {
  try {
    const stored = localStorage.getItem(OPEN_KEY);
    if (stored) return stored === '1';
  } catch {
    // Falls through to the default
  }
  return !isPhone;
}

function setOpen(open, remember = true) {
  box.classList.toggle('open', open);
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', open ? 'Sembunyikan chat' : 'Tampilkan chat');
  if (open) {
    unread = 0;
    peek.classList.add('hidden');
    list.scrollTop = list.scrollHeight;
  } else {
    input.blur();
  }
  badge.textContent = unread ? String(Math.min(99, unread)) : '';
  if (!remember) return;
  try {
    localStorage.setItem(OPEN_KEY, open ? '1' : '0');
  } catch {
    // Without storage the choice lasts until the page closes
  }
}

/** Same name, same color, for everyone in the room */
function nameColor(name) {
  const hue = [...name].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) % 360, 7);
  return `hsl(${hue} 80% 72%)`;
}

/** textContent keeps messages from being read as HTML */
function fillLine(line, { id, name, text }) {
  const author = document.createElement('b');
  author.textContent = id === socket?.id ? 'Anda' : name;
  author.style.color = nameColor(name);
  line.replaceChildren(author, ` ${text}`);
  return line;
}

function addLine(line) {
  // Only follows along when the reader is at the newest message
  const following = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  list.append(line);
  while (list.children.length > MAX_LINES) list.firstChild.remove();
  if (following) list.scrollTop = list.scrollHeight;
}

function addNotice(text) {
  const line = document.createElement('p');
  line.className = 'notice';
  line.textContent = text;
  addLine(line);
  list.scrollTop = list.scrollHeight;
}

function receive(message) {
  if (typeof message?.text !== 'string' || typeof message.name !== 'string') return;
  addLine(fillLine(document.createElement('p'), message));
  if (message.id === socket?.id) list.scrollTop = list.scrollHeight;
  if (box.classList.contains('open')) return;
  unread += 1;
  badge.textContent = String(Math.min(99, unread));
  fillLine(peek, message);
  peek.classList.remove('hidden');
  clearTimeout(peekTimer);
  peekTimer = setTimeout(() => peek.classList.add('hidden'), PEEK_MS);
}

/** Connects the chat to a room; also called after a reconnect, with the messages so far */
export function openChat(roomSocket, history = []) {
  if (socket !== roomSocket) {
    socket?.off('chat', receive);
    socket = roomSocket;
    socket.on('chat', receive);
    unread = 0;
    setOpen(readOpen(), false);
  }
  list.replaceChildren(...history.map((message) => fillLine(document.createElement('p'), message)));
  if (!history.length) addNotice(isPhone ? 'Belum ada pesan. Sapa pemain lain!' : 'Belum ada pesan. Tekan Enter untuk mengetik.');
  list.scrollTop = list.scrollHeight;
  box.classList.remove('hidden');
}

export function closeChat() {
  socket?.off('chat', receive);
  socket = null;
  clearTimeout(peekTimer);
  peek.classList.add('hidden');
  input.value = '';
  input.blur();
  box.classList.add('hidden');
}

function send() {
  const text = input.value.trim();
  if (sending) return;
  input.blur();
  if (!text || !socket) return;
  if (!socket.connected) {
    addNotice('Koneksi putus, pesan belum terkirim.');
    return;
  }
  sending = true;
  socket.timeout(5000).emit('chat', text, (error, result) => {
    sending = false;
    if (!error && result?.ok) {
      if (input.value.trim() === text) input.value = '';
      return;
    }
    addNotice(result?.error || 'Pesan gagal terkirim, coba lagi.');
  });
}

toggle.addEventListener('click', () => {
  setOpen(!box.classList.contains('open'));
  // Keeps Space and Enter for driving instead of pressing this button again
  toggle.blur();
});
form.addEventListener('submit', (event) => {
  event.preventDefault();
  send();
});
// Pressing the button must not close the phone keyboard before the message is sent
form.querySelector('button').addEventListener('pointerdown', (event) => event.preventDefault());

input.addEventListener('focus', () => {
  // A key held while starting to type would otherwise stay pressed
  for (const code of Object.keys(keys)) keys[code] = false;
  box.classList.add('typing');
  list.scrollTop = list.scrollHeight;
});
input.addEventListener('blur', () => box.classList.remove('typing'));
for (const type of ['keydown', 'keyup', 'keypress']) {
  input.addEventListener(type, (event) => {
    // Letters typed here must not steer the car
    event.stopPropagation();
    if (type === 'keydown' && event.key === 'Escape') input.blur();
  });
}
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' || event.repeat || !socket || !state.started) return;
  if (!document.getElementById('result-overlay').classList.contains('hidden')) return;
  event.preventDefault();
  setOpen(true);
  input.focus();
});

// The keyboard of a phone covers the lower part of the page; the chat moves above it
const fitKeyboard = () => box.style.setProperty('--view', `${window.visualViewport.height}px`);
window.visualViewport?.addEventListener('resize', fitKeyboard);
if (window.visualViewport) fitKeyboard();
