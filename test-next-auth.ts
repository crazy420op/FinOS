import { getServerSession, Session, JWT } from 'next-auth';
import { NextAuthOptions } from 'next-auth';

console.log('getServerSession exists:', typeof getServerSession);
console.log('NextAuthOptions exists:', typeof NextAuthOptions);
console.log('Session type:', typeof Session);
console.log('JWT type:', typeof JWT);
