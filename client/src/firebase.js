
import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { getDatabase } from "firebase/database";


// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyBAQhb69GtpuUe0_4RzX7nCCagGwpvZZTc",
  authDomain: "orbit-158ac.firebaseapp.com",
  databaseURL: "https://orbit-158ac-default-rtdb.asia-southeast1.firebasedatabase.app",
  projectId: "orbit-158ac",
  storageBucket: "orbit-158ac.firebasestorage.app",
  messagingSenderId: "458880744767",
  appId: "1:458880744767:web:96469c41ea064f2c6ca78a",
  measurementId: "G-0B5FS4RBE9"
};

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getDatabase(app);
