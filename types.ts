export enum AppTab {
  HOME = "home",
  COMMUNITY = "community",
  SCAN = "scan",
  ACHIEVEMENTS = "achievements",
  PROFILE = "profile",
  LEARN = "learn",
  CYBER = "cyber",
  AUTH = "auth",
  ADMIN = "admin",
  TEACHER = "teacher",
  CHAT = "chat",
}

export interface UserProfile {
  uid: string;
  name: string;
  role: "student" | "teacher" | "admin";
  streak: number;
  xp: number;
  leafPoints: number;
  badges: string[];
  avatar: string;
  friends: string[];
  friendRequestsReceived: string[];
  friendRequestsSent: string[];
  totalActions: number;
  quizzesPassed: number;
  recycledCount: number;
  chatCount: number;
  totalReactionsReceived: number;
  savedLessonIds: string[];
  completedLessonIds: string[];
  createdAt: string;
}

export interface GlobalSettings {
  id: "app-config";
  announcement: {
    message: string;
    type: "info" | "warning" | "success";
    active: boolean;
  };
  maintenanceMode: boolean;
  featuredLessonId: string | null;
  globalEcoGoal: {
    target: number;
    current: number;
    label: string;
  };
}

export interface Comment {
  id: string;
  author: string;
  authorId: string;
  content: string;
  timestamp: string;
}

export interface Post {
  id: string;
  author: string;
  authorId: string;
  authorRole?: "student" | "teacher" | "admin";
  avatar: string;
  content: string;
  image?: string; // Optional base64 or URL string for post images
  lessonId?: string; // Optional reference to a lesson
  timestamp: string;
  reactions: { [emoji: string]: string[] }; // List of user UIDs who reacted with this emoji
  comments: Comment[];
}

export interface Lesson {
  id: string;
  title: string;
  category: "Environment" | "CyberSecurity";
  content: string;
  duration: string;
  quizzes: Quiz[];
  status?: "pending" | "approved";
  teacherId?: string;
}

export interface Article {
  id: string;
  title: string;
  category: "Green" | "Safe" | "Lifestyle";
  snippet: string;
  content: string;
  duration: string;
  icon: string;
  status?: "pending" | "approved";
  authorId?: string;
}

export interface Quiz {
  question: string;
  options: string[];
  correctIndex: number;
}
