import { Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import { verifyToken } from '../utils/jwt';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { signDeep } from '../services/privateFiles';
import { registerCallHandlers } from './calls';

export function initSockets(httpServer: HttpServer) {
  const origins = (env.corsOrigin || '').split(',').map((s) => s.trim()).filter(Boolean);
  const io = new Server(httpServer, {
    cors: { origin: origins.includes('*') && env.nodeEnv !== 'production' ? true : ['https://www.nhealth.com.ng', 'https://nhealth.com.ng', 'https://admin.nhealth.com.ng', 'capacitor://localhost', 'https://localhost', ...(env.nodeEnv !== 'production' ? ['http://localhost:5173'] : []), ...origins.filter((o) => o !== '*')] },
  });
  // Private file links inside live events are signed like API responses (see services/privateFiles).
  const BO: any = Object.getPrototypeOf(io.to('_'));
  const emit0 = BO.emit;
  BO.emit = function (ev: string, ...args: any[]) { return emit0.call(this, ev, ...args.map((a) => signDeep(a))); };

  // Every socket must present the same JWT used for REST calls.
  io.use((socket, next) => {
    const token = socket.handshake.auth?.token as string | undefined;
    if (!token) return next(new Error('Missing auth token'));
    let payload: any;
    try { payload = verifyToken(token, env.jwtSecret); } catch { return next(new Error('Invalid auth token')); }
    // Same checks as the REST API: suspended/deleted accounts and signed-out sessions can't listen in.
    prisma.user.findUnique({ where: { id: payload.userId }, select: { isActive: true, deletedAt: true, tokenVersion: true, verificationStatus: true } }).then((u) => {
      if (!u || !u.isActive || u.deletedAt) return next(new Error('Account is not active'));
      if ((payload.tv ?? 0) !== u.tokenVersion) return next(new Error('Session expired'));
      socket.data.userId = payload.userId;
      socket.data.role = payload.role;
      // Providers get role-wide alerts (new emergencies with patients' locations) only once verified.
      socket.data.roleRoom = ['PATIENT', 'ADMIN'].includes(payload.role) || u.verificationStatus === 'VERIFIED';
      next();
    }).catch(() => next(new Error('Try again')));
  });

  io.on('connection', (socket) => {
    const { userId, role } = socket.data;
    socket.join(`user:${userId}`);
    if (socket.data.roleRoom) socket.join(`role:${role}`);

    // Ambulance live location: persisted, and sent ONLY to the patient(s) whose active emergency
    // this ambulance is serving - never broadcast to everyone.
    socket.on('ambulance:location', async (data: { lat: number; lng: number }) => {
      if (role !== 'AMBULANCE' || typeof data?.lat !== 'number' || typeof data?.lng !== 'number') return;
      try {
        const amb = await prisma.ambulanceProfile.update({
          where: { userId }, data: { currentLat: data.lat, currentLng: data.lng, lastLocationAt: new Date() },
        });
        const active = await prisma.emergencyRequest.findMany({
          where: { ambulanceId: amb.id, status: { in: ['ACCEPTED', 'EN_ROUTE', 'ARRIVED'] } },
          include: { patient: { select: { userId: true } } },
        });
        active.forEach((r) => io.to(`user:${r.patient.userId}`).emit('ambulance:location', { requestId: r.id, lat: data.lat, lng: data.lng, at: Date.now() }));
      } catch { /* ignore */ }
    });

    registerCallHandlers(io, socket);

    // Typing indicator for chat
    socket.on('message:typing', (data: { to: string }) => {
      if (data?.to) io.to(`user:${data.to}`).emit('message:typing', { from: userId });
    });
  });

  return io;
}
