import {
  onChildAdded,
  onChildRemoved,
  onDisconnect,
  onValue,
  push,
  ref,
  remove,
  set,
  update,
} from 'firebase/database';
import { db } from '../firebase.js';

const CONTINENTS = new Set([
  'Africa',
  'Asia',
  'Europe',
  'North America',
  'South America',
  'Oceania',
  'Antarctica',
]);

const BLOCKLIST_KEY = 'orbit:blocked-users';
const INVITE_TIMEOUT_MS = 20000;

function publicProfile(profile = {}) {
  const showContinent = profile.showContinent === true;
  const continent = typeof profile.continent === 'string' && CONTINENTS.has(profile.continent)
    ? profile.continent
    : '';

  return {
    showContinent,
    continent: showContinent ? continent : '',
  };
}

function getBlockedUsers() {
  try {
    const parsed = JSON.parse(localStorage.getItem(BLOCKLIST_KEY) || '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

function roomPath(requesterUid, targetUid, roomKey) {
  return `rooms/${requesterUid}/${targetUid}/${roomKey}`;
}

export function createMatchmakingSession({
  uid,
  profile,
  onSearching = () => {},
  onMatched = () => {},
  onMessage = () => {},
  onPartnerLeft = () => {},
  onError = () => {},
}) {
  if (!uid) throw new Error('A signed-in Firebase user is required.');

  const myProfile = publicProfile(profile);
  const blockedUsers = getBlockedUsers();
  const myQueueRef = ref(db, `queue/${uid}`);
  const queueRootRef = ref(db, 'queue');
  const myInvitationsRef = ref(db, `invitations/${uid}`);

  let stopped = false;
  let joining = false;
  let roomReady = false;
  let partnerUid = null;
  let activeRoomRef = null;
  let activeRoomPath = null;
  let activeInviteRef = null;
  let activeRef = null;
  let queueUnsubscribe = null;
  let incomingUnsubscribe = null;
  let invitationUnsubscribe = null;
  let messagesUnsubscribe = null;
  let activeUnsubscribe = null;
  let roomUnsubscribe = null;
  let inviteTimer = null;
  let attemptedTargetUid = null;
  const triedTargets = new Set();
  let latestQueue = {};
  let messageTimes = [];

  function reportError(error) {
    if (!stopped) onError(error?.message || String(error));
  }

  async function safeRemove(reference) {
    if (!reference) return;
    try {
      await remove(reference);
    } catch (error) {
      // A partner may already have removed the shared room or invitation.
      if (error?.code !== 'PERMISSION_DENIED') reportError(error);
    }
  }

  function clearInviteTimer() {
    if (inviteTimer) clearTimeout(inviteTimer);
    inviteTimer = null;
  }

  function subscribeToRoom({ requesterUid, targetUid, roomKey, createRoom, targetProfile }) {
    if (stopped || activeRoomRef) return;

    partnerUid = uid === requesterUid ? targetUid : requesterUid;
    activeRoomPath = roomPath(requesterUid, targetUid, roomKey);
    activeRoomRef = ref(db, activeRoomPath);
    activeRef = ref(db, `${activeRoomPath}/active/${uid}`);

    roomUnsubscribe = onValue(activeRoomRef, async (snapshot) => {
      if (stopped) return;

      if (!snapshot.exists()) {
        if (roomReady) {
          roomReady = false;
          onPartnerLeft();
        }
        return;
      }

      if (roomReady) return;
      roomReady = true;
      const room = snapshot.val() || {};
      const otherProfile = room.profiles?.[partnerUid] || targetProfile || {};

      onMatched({
        uid: partnerUid,
        continent: otherProfile.showContinent === true && CONTINENTS.has(otherProfile.continent)
          ? otherProfile.continent
          : null,
      });

      try {
        await set(activeRef, true);
        await onDisconnect(activeRef).remove();
        await onDisconnect(activeRoomRef).remove();
      } catch (error) {
        reportError(error);
      }

      const messagesRef = ref(db, `${activeRoomPath}/messages`);
      messagesUnsubscribe = onChildAdded(messagesRef, (messageSnapshot) => {
        const message = messageSnapshot.val();
        if (!message || typeof message.text !== 'string') return;
        onMessage({
          id: messageSnapshot.key,
          senderId: message.senderId,
          text: message.text,
          sentAt: message.sentAt || Date.now(),
        });
      }, reportError);

      const activeUsersRef = ref(db, `${activeRoomPath}/active`);
      activeUnsubscribe = onChildRemoved(activeUsersRef, (removedSnapshot) => {
        if (removedSnapshot.key === partnerUid && !stopped) {
          roomReady = false;
          onPartnerLeft();
        }
      }, reportError);
    }, reportError);

    if (createRoom) {
      const profiles = {
        [requesterUid]: requesterUid === uid ? myProfile : publicProfile(targetProfile),
        [targetUid]: targetUid === uid ? myProfile : publicProfile(targetProfile),
      };

      const roomData = {
        requesterUid,
        targetUid,
        roomKey,
        participants: {
          [requesterUid]: true,
          [targetUid]: true,
        },
        profiles,
        createdAt: Date.now(),
      };

      set(activeRoomRef, roomData).catch(reportError);
    }
  }

  async function acceptInvitation(snapshot) {
    if (stopped || joining) return;
    const invitation = snapshot.val();
    if (!invitation || invitation.status !== 'pending') return;
    if (invitation.targetUid !== uid || invitation.requesterUid >= uid) return;
    if (blockedUsers.has(invitation.requesterUid)) return;

    joining = true;
    activeInviteRef = snapshot.ref;
    clearInviteTimer();

    try {
      await safeRemove(myQueueRef);
      await update(snapshot.ref, { status: 'accepted' });
      subscribeToRoom({
        requesterUid: invitation.requesterUid,
        targetUid: uid,
        roomKey: invitation.roomKey,
        createRoom: false,
      });
    } catch (error) {
      joining = false;
      reportError(error);
    }
  }

  async function inviteCandidate(candidateUid, candidateProfile) {
    if (stopped || joining || attemptedTargetUid || candidateUid <= uid) return;

    attemptedTargetUid = candidateUid;
    triedTargets.add(candidateUid);
    const roomKey = push(ref(db, `rooms/${uid}/${candidateUid}`)).key;
    const invitationRef = ref(db, `invitations/${candidateUid}/${uid}`);
    activeInviteRef = invitationRef;

    invitationUnsubscribe = onValue(invitationRef, async (snapshot) => {
      const invitation = snapshot.val();
      if (stopped || joining || invitation?.status !== 'accepted') return;

      joining = true;
      clearInviteTimer();
      try {
        await safeRemove(myQueueRef);
        subscribeToRoom({
          requesterUid: uid,
          targetUid: candidateUid,
          roomKey,
          createRoom: true,
          targetProfile: candidateProfile,
        });
      } catch (error) {
        reportError(error);
      }
    }, reportError);

    try {
      await set(invitationRef, {
        requesterUid: uid,
        targetUid: candidateUid,
        roomKey,
        status: 'pending',
        createdAt: Date.now(),
      });
      await onDisconnect(invitationRef).remove();

      inviteTimer = setTimeout(async () => {
        if (stopped || joining) return;
        if (invitationUnsubscribe) invitationUnsubscribe();
        invitationUnsubscribe = null;
        await safeRemove(invitationRef);
        activeInviteRef = null;
        attemptedTargetUid = null;
        inspectQueue({ val: () => latestQueue });
      }, INVITE_TIMEOUT_MS);
    } catch (error) {
      if (invitationUnsubscribe) invitationUnsubscribe();
      invitationUnsubscribe = null;
      activeInviteRef = null;
      attemptedTargetUid = null;
      if (error?.code !== 'PERMISSION_DENIED') reportError(error);
    }
  }

  async function inspectQueue(snapshot) {
    if (stopped || joining || attemptedTargetUid) return;
    const queue = snapshot.val() || {};
    latestQueue = queue;
    const candidates = Object.entries(queue)
      .filter(([candidateUid, entry]) => (
        candidateUid !== uid &&
        candidateUid > uid &&
        entry?.uid === candidateUid &&
        entry?.status === 'waiting' &&
        !blockedUsers.has(candidateUid) &&
        !triedTargets.has(candidateUid)
      ))
      .sort(() => Math.random() - 0.5);

    if (candidates.length > 0) {
      const [candidateUid, entry] = candidates[0];
      await inviteCandidate(candidateUid, {
        showContinent: entry.showContinent === true,
        continent: entry.showContinent === true ? entry.continent : '',
      });
    }
  }

  async function start() {
    if (stopped) throw new Error('This matchmaking session has already ended.');
    onSearching();

    try {
      await set(myQueueRef, {
        uid,
        status: 'waiting',
        showContinent: myProfile.showContinent,
        continent: myProfile.continent,
        joinedAt: Date.now(),
      });
      await onDisconnect(myQueueRef).remove();

      incomingUnsubscribe = onChildAdded(myInvitationsRef, acceptInvitation, reportError);
      queueUnsubscribe = onValue(queueRootRef, inspectQueue, reportError);
    } catch (error) {
      reportError(error);
      throw error;
    }
  }

  async function sendMessage(text) {
    const cleanText = String(text || '').trim();
    if (!cleanText || cleanText.length > 2000 || stopped || !roomReady || !activeRoomPath) return;

    const now = Date.now();
    messageTimes = messageTimes.filter((time) => now - time < 10000);
    if (messageTimes.length >= 12) {
      onError('Please slow down before sending another message.');
      return;
    }
    messageTimes.push(now);

    try {
      const messagesRef = ref(db, `${activeRoomPath}/messages`);
      const messageRef = push(messagesRef);
      await set(messageRef, {
        senderId: uid,
        text: cleanText,
        sentAt: now,
      });
    } catch (error) {
      reportError(error);
    }
  }

  async function leave({ block = false } = {}) {
    if (stopped) return;
    stopped = true;
    clearInviteTimer();

    if (block && partnerUid) {
      blockedUsers.add(partnerUid);
      try {
        localStorage.setItem(BLOCKLIST_KEY, JSON.stringify([...blockedUsers]));
      } catch {
        // Blocking still disconnects this session if storage is unavailable.
      }
    }

    [queueUnsubscribe, incomingUnsubscribe, invitationUnsubscribe, messagesUnsubscribe, activeUnsubscribe, roomUnsubscribe]
      .forEach((unsubscribe) => {
        if (typeof unsubscribe === 'function') unsubscribe();
      });

    await Promise.allSettled([
      safeRemove(myQueueRef),
      activeRef ? safeRemove(activeRef) : Promise.resolve(),
      activeRoomRef ? safeRemove(activeRoomRef) : Promise.resolve(),
      activeInviteRef ? safeRemove(activeInviteRef) : Promise.resolve(),
    ]);
  }

  return {
    start,
    sendMessage,
    leave,
    block: () => leave({ block: true }),
  };
}
