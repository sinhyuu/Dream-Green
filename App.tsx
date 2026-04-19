import React, { useState, useEffect, useRef } from "react";
import {
  AppTab,
  UserProfile,
  Post,
  Comment,
  Article,
  Lesson,
  GlobalSettings,
} from "./types";
import { LESSONS, BADGES, ARTICLES, PASSWORD_LEVELS } from "./constants";
import {
  analyzeItem,
  chatWithGemini,
  searchEcoInfo,
  analyzeEcoPost,
} from "./src/services/geminiService";
import { auth, db } from "./firebase";
import { AuthScreen } from "./src/components/AuthScreen";
import * as userService from "./src/services/userService";
import * as contentService from "./src/services/contentService";
import { onAuthStateChanged, signOut, User } from "firebase/auth";
import {
  doc,
  setDoc,
  getDoc,
  onSnapshot,
  collection,
  query,
  orderBy,
  limit,
  updateDoc,
  arrayUnion,
  arrayRemove,
  increment,
  Timestamp,
  getDocFromServer,
  addDoc,
  serverTimestamp,
  getDocs,
} from "firebase/firestore";

// --- Error Handling ---

async function testConnection() {
  try {
    console.log("Testing Firestore connection with config:", {
      projectId: auth.app.options.projectId,
      databaseId: (db as any)._databaseId?.database || "(default)",
    });
    await getDocFromServer(doc(db, "test", "connection"));
    console.log("Firestore connection successful!");
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("the client is offline")
    ) {
      console.error(
        "Please check your Firebase configuration. The Firestore backend is unreachable. This may be due to a network issue or an incorrect database ID.",
      );
    } else {
      console.error("Firestore connection test failed:", error);
    }
  }
}

testConnection();

enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: any;
}

class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  public state: ErrorBoundaryState;

  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: any) {
    return { hasError: true, error };
  }

  componentDidCatch(error: any, errorInfo: any) {
    console.error("Uncaught error:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      let errorMessage = "Something went wrong.";
      try {
        const parsed = JSON.parse(this.state.error.message);
        if (parsed.error) errorMessage = parsed.error;
      } catch (e) {
        errorMessage = this.state.error.message || errorMessage;
      }

      return (
        <div className="min-h-screen bg-rose-50 flex items-center justify-center p-6">
          <div className="bg-white p-8 rounded-[40px] shadow-xl max-w-md text-center space-y-4 border-2 border-rose-200">
            <div className="text-5xl">⚠️</div>
            <h2 className="text-2xl font-black text-rose-600">Oops!</h2>
            <p className="text-zinc-600 font-bold">{errorMessage}</p>
            <button
              onClick={() => window.location.reload()}
              className="bg-rose-500 text-white px-8 py-3 rounded-2xl font-black uppercase tracking-widest shadow-lg active:scale-95 transition-all"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

// --- Sub-components ---

const AnnouncementBanner: React.FC<{ settings: GlobalSettings | null }> = ({
  settings,
}) => {
  if (!settings || !settings.announcement.active) return null;

  const colors = {
    info: "bg-emerald-500 text-white",
    warning: "bg-amber-500 text-white",
    success: "bg-blue-500 text-white",
  };

  return (
    <div
      className={`px-6 py-3 ${colors[settings.announcement.type]} animate-in slide-in-from-top duration-500 relative z-[60] flex items-center justify-center gap-3`}
    >
      <span className="text-lg">📢</span>
      <p className="text-[10px] font-black uppercase tracking-widest text-center">
        {settings.announcement.message}
      </p>
    </div>
  );
};

const Layout: React.FC<{
  children: React.ReactNode;
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  user: UserProfile;
  globalSettings: GlobalSettings | null;
}> = ({ children, activeTab, onTabChange, user, globalSettings }) => {
  const tabs = [
    { id: AppTab.HOME, icon: "🏠", label: "Home" },
    { id: AppTab.COMMUNITY, icon: "💬", label: "Social" },
    { id: AppTab.SCAN, icon: "📷", label: "Scan", primary: true },
    { id: AppTab.CHAT, icon: "🤖", label: "Leafy" },
    { id: AppTab.PROFILE, icon: "👤", label: "Me" },
  ];

  if (user.role === "admin") {
    tabs.push({ id: AppTab.ADMIN, icon: "🛡️", label: "Admin" });
  }

  return (
    <div className="min-h-screen flex flex-col max-w-md mx-auto bg-dream-green dark:bg-zinc-950 shadow-xl relative overflow-hidden transition-colors duration-500">
      <AnnouncementBanner settings={globalSettings} />
      <main className="flex-1 overflow-y-auto pb-24 p-6">{children}</main>

      <nav className="fixed bottom-0 left-0 right-0 max-w-md mx-auto bg-white/90 dark:bg-zinc-900/90 backdrop-blur-md border-t border-zinc-200 dark:border-zinc-800 flex justify-around py-3 safe-bottom z-50">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => onTabChange(tab.id as AppTab)}
            className={`flex flex-col items-center transition-all ${activeTab === tab.id ? "text-emerald-600 dark:text-neon-green scale-110" : "text-zinc-400"}`}
          >
            {tab.primary ? (
              <div className="bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 p-3 rounded-full -mt-8 shadow-lg shadow-emerald-200 dark:shadow-neon-green/40 border-4 border-white dark:border-zinc-900">
                <span className="text-xl leading-none">📸</span>
              </div>
            ) : (
              <span className="text-2xl mb-1">{tab.icon}</span>
            )}
            <span className="text-[10px] font-bold tracking-tight">
              {tab.label}
            </span>
          </button>
        ))}
      </nav>
    </div>
  );
};

const Header: React.FC<{ user: UserProfile | null; showStreak: boolean }> = ({
  user,
  showStreak,
}) => {
  if (!user) return null;

  return (
    <header className="mb-8 mt-4 animate-in fade-in slide-in-from-top-4 duration-700">
      <div className="flex justify-between items-start mb-2">
        <div>
          <h1 className="text-3xl font-black text-zinc-800 dark:text-zinc-100 tracking-tight">
            Hey {user.name},
          </h1>
          <p className="text-zinc-500 dark:text-emerald-400/60 text-sm font-bold">
            ready to dream green today?
          </p>
        </div>
        {showStreak && (
          <div className="bg-emerald-100 dark:bg-emerald-900/40 px-4 py-2 rounded-2xl border border-emerald-200 dark:border-neon-green/30 flex items-center gap-2 shadow-sm">
            <span className="text-lg">🌿</span>
            <span className="font-black text-emerald-700 dark:text-neon-green text-sm tracking-tighter">
              {user.streak} Days
            </span>
          </div>
        )}
      </div>
    </header>
  );
};

const AVATAR_OPTIONS = [
  "https://picsum.photos/seed/green/100/100",
  "https://picsum.photos/seed/leaf/100/100",
  "https://picsum.photos/seed/ocean/100/100",
  "https://picsum.photos/seed/forest/100/100",
  "https://picsum.photos/seed/earth/100/100",
  "https://picsum.photos/seed/sky/100/100",
];

const POPULAR_HASHTAGS = [
  "#DreamGreen",
  "#EcoChallenge",
  "#CyberAware",
  "#Sustainability",
  "#GreenLiving",
  "#CyberSafe",
];

const GUEST_USER: UserProfile = {
  uid: "guest",
  name: "Guest Hero",
  role: "student",
  streak: 1,
  xp: 0,
  leafPoints: 0,
  badges: ["rookie"],
  avatar: AVATAR_OPTIONS[0],
  friends: [],
  friendRequestsReceived: [],
  friendRequestsSent: [],
  totalActions: 0,
  quizzesPassed: 0,
  recycledCount: 0,
  chatCount: 0,
  totalReactionsReceived: 0,
  savedLessonIds: [],
  completedLessonIds: [],
  createdAt: new Date().toISOString(),
};

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>(AppTab.HOME);
  const [communityFeedFilter, setCommunityFeedFilter] = useState<
    "explore" | "friends"
  >("explore");
  const [followingSort, setFollowingSort] = useState<"recent" | "top">(
    "recent",
  );
  const [learnHubFilter, setLearnHubFilter] = useState<
    "quizzes" | "reading" | "saved"
  >("quizzes");
  const [searchTerm, setSearchTerm] = useState("");
  const [lessonCategoryFilter, setLessonCategoryFilter] = useState<
    "all" | "Environment" | "CyberSecurity"
  >("all");
  const [selectedArticle, setSelectedArticle] = useState<Article | null>(null);
  const [selectedLesson, setSelectedLesson] = useState<Lesson | null>(null);
  const [isDarkMode, setIsDarkMode] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsName, setSettingsName] = useState("");
  const [settingsAvatar, setSettingsAvatar] = useState("");
  const [globalSettings, setGlobalSettings] = useState<GlobalSettings | null>(
    null,
  );
  const [adminStats, setAdminStats] = useState({
    totalUsers: 0,
    totalPosts: 0,
  });

  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isAuthReady, setIsAuthReady] = useState(false);

  const [user, setUser] = useState<UserProfile | null>(null);

  const [activeQuiz, setActiveQuiz] = useState<Lesson | null>(null);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(0);
  const [selectedQuizOption, setSelectedQuizOption] = useState<number | null>(
    null,
  );
  const [quizFeedback, setQuizFeedback] = useState<{
    correct: boolean;
    message: string;
  } | null>(null);
  const [quizScore, setQuizScore] = useState(0);
  const [quizCompleted, setQuizCompleted] = useState(false);

  const [posts, setPosts] = useState<Post[]>([]);
  const [lessons, setLessons] = useState<Lesson[]>(LESSONS);
  const [articles, setArticles] = useState<Article[]>(ARTICLES);

  const [newLesson, setNewLesson] = useState<Omit<Lesson, "id">>({
    title: "",
    category: "Environment",
    content: "",
    duration: "",
    quizzes: [{ question: "", options: ["", "", "", ""], correctIndex: 0 }],
  });
  const [newArticle, setNewArticle] = useState<Omit<Article, "id">>({
    title: "",
    category: "Green",
    snippet: "",
    content: "",
    duration: "",
    icon: "📝",
  });

  const [isPosting, setIsPosting] = useState(false);
  const [showHashtags, setShowHashtags] = useState(false);
  const [isSearchingFriends, setIsSearchingFriends] = useState(false);
  const [showRequests, setShowRequests] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [incomingRequests, setIncomingRequests] = useState<any[]>([]);
  const [sentRequests, setSentRequests] = useState<any[]>([]);
  const [userSearchResults, setUserSearchResults] = useState<UserProfile[]>([]);
  const [isSearchingUsers, setIsSearchingUsers] = useState(false);
  const [newPostContent, setNewPostContent] = useState("");
  const [newPostImage, setNewPostImage] = useState<string | null>(null);
  const [selectedLessonIdForPost, setSelectedLessonIdForPost] = useState<
    string | null
  >(null);
  const [activeCommentPostId, setActiveCommentPostId] = useState<string | null>(
    null,
  );
  const [newCommentContent, setNewCommentContent] = useState("");

  // Gemini Chat State
  const [chatHistory, setChatHistory] = useState<
    { role: "user" | "model"; text: string }[]
  >([]);
  const [chatInput, setChatInput] = useState("");
  const [isChatLoading, setIsChatLoading] = useState(false);
  const [isAnalyzingPost, setIsAnalyzingPost] = useState(false);
  const [postAnalysis, setPostAnalysis] = useState<{
    impactScore: number;
    feedback: string;
    suggestion: string;
  } | null>(null);

  const [recycledItemName, setRecycledItemName] = useState("");
  const [recycledItemType, setRecycledItemType] = useState("Plastic");
  const [isTrackingRecycle, setIsTrackingRecycle] = useState(false);

  const [testPassword, setTestPassword] = useState("");
  const [passwordStrength, setPasswordStrength] = useState<{
    score: number;
    label: string;
    color: string;
  }>({ score: 0, label: "Weak", color: "bg-rose-500" });
  const [currentPasswordLevel, setCurrentPasswordLevel] = useState(0);
  const [isLevelComplete, setIsLevelComplete] = useState(false);

  const [scanResult, setScanResult] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // User Preferences
  const [prefs, setPrefs] = useState({
    notifications: true,
    publicProfile: true,
    showStreak: true,
    compactFeed: false,
    ecoMode: false,
    soundEffects: true,
  });

  // Auth Listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        setIsAuthenticated(true);
        try {
          const data = await userService.getUserProfile(firebaseUser.uid);
          if (data) {
            const hydrated = { ...GUEST_USER, ...data };
            if (
              firebaseUser.email === "chanthearysaing099@gmail.com" &&
              hydrated.role !== "admin"
            ) {
              hydrated.role = "admin";
            }
            setUser(hydrated);
            setIsAuthenticated(true);
          } else {
            // No profile found, create one (handles Google Sign-In and Anonymous)
            const newUser: UserProfile = {
              ...GUEST_USER,
              uid: firebaseUser.uid,
              name:
                firebaseUser.displayName ||
                (firebaseUser.isAnonymous ? "Guest Hero" : "Eco Hero"),
              avatar:
                firebaseUser.photoURL ||
                AVATAR_OPTIONS[
                  Math.floor(Math.random() * AVATAR_OPTIONS.length)
                ],
              createdAt: new Date().toISOString(),
            };
            await userService.createUserProfile(firebaseUser.uid, newUser);
            setUser(newUser);
            setIsAuthenticated(true);
          }
        } catch (error) {
          console.error("Error fetching profile:", error);
          setUser(null);
          setIsAuthenticated(false);
        }
      } else {
        setIsAuthenticated(false);
        setUser(null);
      }
      setIsAuthReady(true);
    });
    return unsubscribe;
  }, []);

  // Real-time User Profile Sync
  useEffect(() => {
    if (!isAuthenticated || !auth.currentUser) return;

    const unsubscribe = userService.subscribeToUserProfile(
      auth.currentUser.uid,
      (data) => {
        const hydrated = { ...GUEST_USER, ...data };
        if (
          auth.currentUser?.email === "chanthearysaing099@gmail.com" &&
          hydrated.role !== "admin"
        ) {
          hydrated.role = "admin";
        }
        setUser(hydrated);
      },
    );

    return unsubscribe;
  }, [isAuthenticated]);

  // Real-time Global Settings Sync
  useEffect(() => {
    const unsubscribe = onSnapshot(
      doc(db, "globalSettings", "app-config"),
      (snapshot) => {
        if (snapshot.exists()) {
          setGlobalSettings(snapshot.data() as GlobalSettings);
        } else if (user?.role === "admin") {
          // Initialize if not exists and user is admin
          const initialSettings: GlobalSettings = {
            id: "app-config",
            announcement: {
              message: "Welcome to Dream Green!",
              type: "info",
              active: true,
            },
            maintenanceMode: false,
            featuredLessonId: null,
            globalEcoGoal: {
              target: 10000,
              current: 1250,
              label: "Global Recycling Goal",
            },
          };
          setDoc(
            doc(db, "globalSettings", "app-config"),
            initialSettings,
          ).catch((err) => {
            console.error("Failed to initialize global settings:", err);
          });
        }
      },
      (error) => {
        handleFirestoreError(
          error,
          OperationType.GET,
          "globalSettings/app-config",
        );
      },
    );
    return unsubscribe;
  }, [user?.role]);

  // List of all users for admin
  const [allUsers, setAllUsers] = useState<UserProfile[]>([]);
  // Admin Stats Fetching
  useEffect(() => {
    if (activeTab === AppTab.ADMIN && user?.role === "admin") {
      const unsub = userService.subscribeToAllUsers((users) => {
        setAllUsers(users);
        setAdminStats((prev) => ({ ...prev, totalUsers: users.length }));
      });
      const fetchStats = async () => {
        try {
          const postsSnap = await getDocs(collection(db, "posts"));
          setAdminStats((prev) => ({ ...prev, totalPosts: postsSnap.size }));
        } catch (error) {
          console.error("Error fetching admin stats:", error);
        }
      };
      fetchStats();
      return unsub;
    }
  }, [activeTab, user]);

  // Real-time Posts Sync
  useEffect(() => {
    if (!isAuthenticated) return;

    const q = query(
      collection(db, "posts"),
      orderBy("timestamp", "desc"),
      limit(50),
    );
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const fetchedPosts = snapshot.docs.map((doc) => {
          const data = doc.data();
          return {
            ...data,
            id: doc.id,
            timestamp: data.timestamp?.toDate
              ? data.timestamp.toDate().toLocaleString()
              : "Just now",
          } as Post;
        });
        setPosts(fetchedPosts);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, "posts");
      },
    );

    return unsubscribe;
  }, [isAuthenticated]);

  // Hydrate Friend Profiles
  useEffect(() => {
    if (!user?.friends || user.friends.length === 0) return;

    user.friends.forEach(async (id) => {
      if (!userProfiles[id]) {
        try {
          const profile = await userService.getUserProfile(id);
          if (profile) {
            setUserProfiles((prev) => ({ ...prev, [id]: profile }));
          }
        } catch (error) {
          console.error(`Error hydrating friend profile ${id}:`, error);
        }
      }
    });
  }, [user?.friends]);

  // Real-time Lessons & Articles Sync
  useEffect(() => {
    if (!isAuthenticated) return;

    const unsubLessons = contentService.subscribeToLessons((data) => {
      // Merge fetched lessons with built-in LESSONS, ensuring no duplicates by ID just in case
      // Or simply append them since built-ins have unique string IDs
      setLessons([...LESSONS, ...data]);
    });

    const unsubArticles = contentService.subscribeToArticles((data) => {
      setArticles([...ARTICLES, ...data]);
    });

    return () => {
      unsubLessons();
      unsubArticles();
    };
  }, [isAuthenticated]);

  // Friend Request Listeners
  useEffect(() => {
    if (!isAuthenticated || !user) return;

    // Listen for incoming requests
    const unsubIncoming = userService.subscribeToIncomingRequests(
      user.uid,
      (requests) => {
        setIncomingRequests(requests);
      },
    );

    // Listen for sent requests (to handle acceptance acknowledgment)
    const unsubSent = userService.subscribeToSentRequests(
      user.uid,
      (requests) => {
        setSentRequests(requests);

        // Automatic acceptance acknowledgement:
        // If a sent request is 'accepted', add the friend to local profile and delete the request
        requests.forEach(async (req) => {
          if (req.status === "accepted") {
            try {
              // Alice (sender) acknowledges Bob (receiver)'s acceptance
              if (!user.friends?.includes(req.receiverUid)) {
                await userService.updateUserProfile(user.uid, {
                  friends: arrayUnion(req.receiverUid) as any,
                });
              }
              // Cleanup the request document
              await userService.removeFriendRequest(req.id);
            } catch (error) {
              console.error(
                "Error acknowledging friend request acceptance:",
                error,
              );
            }
          }
        });
      },
    );

    return () => {
      unsubIncoming();
      unsubSent();
    };
  }, [isAuthenticated, user?.uid]);

  const handleSearchUsers = async (queryStr: string) => {
    if (!queryStr.trim()) {
      setUserSearchResults([]);
      return;
    }
    setIsSearchingUsers(true);
    try {
      const q = query(collection(db, "users"), limit(20)); // Basic search, ideally filter by name prefix
      const snap = await getDocs(q);
      const results = snap.docs
        .map((doc) => doc.data() as UserProfile)
        .filter(
          (u) =>
            u.uid !== user?.uid &&
            u.name.toLowerCase().includes(queryStr.toLowerCase()),
        );
      setUserSearchResults(results);
    } catch (error) {
      console.error("Search error:", error);
    } finally {
      setIsSearchingUsers(false);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setActiveTab(AppTab.HOME);
    } catch (error) {
      console.error("Logout error:", error);
    }
  };

  useEffect(() => {
    if (isDarkMode) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [isDarkMode]);

  useEffect(() => {
    if (!user) return;
    const newBadges = [...(user.badges || [])];
    let changed = false;

    // Zero Waste Starter: First 5 eco actions
    if ((user.totalActions || 0) >= 5 && !newBadges.includes("zero")) {
      newBadges.push("zero");
      changed = true;
    }

    // Cyber Guardian: Passed a security quiz
    if ((user.quizzesPassed || 0) >= 1 && !newBadges.includes("cyber")) {
      newBadges.push("cyber");
      changed = true;
    }

    // Recycling Pro: Tracked 10 recycled items
    if ((user.recycledCount || 0) >= 10 && !newBadges.includes("recycler")) {
      newBadges.push("recycler");
      changed = true;
    }

    // Eco Talker: Chatted with Leafy 5 times
    if ((user.chatCount || 0) >= 5 && !newBadges.includes("chatty")) {
      newBadges.push("chatty");
      changed = true;
    }

    // Green Scholar: Passed 3 quizzes
    if ((user.quizzesPassed || 0) >= 3 && !newBadges.includes("scholar")) {
      newBadges.push("scholar");
      changed = true;
    }

    // Eco Influencer: Got 10 reactions on posts
    if (
      (user.totalReactionsReceived || 0) >= 10 &&
      !newBadges.includes("influencer")
    ) {
      newBadges.push("influencer");
      changed = true;
    }

    // Earth Defender: 7-day streak reached
    if ((user.streak || 0) >= 7 && !newBadges.includes("defender")) {
      newBadges.push("defender");
      changed = true;
    }

    if (changed) {
      setUser((prev) => (prev ? { ...prev, badges: newBadges } : null));
    }
  }, [
    user?.totalActions,
    user?.quizzesPassed,
    user?.streak,
    user?.badges,
    user?.recycledCount,
    user?.chatCount,
    user?.totalReactionsReceived,
  ]);

  const handleAddPost = async () => {
    if (!newPostContent.trim() && !newPostImage) return;
    if (!user) return;

    try {
      const postData = {
        author: user.name,
        authorId: user.uid,
        authorRole: user.role,
        avatar: user.avatar,
        content: newPostContent,
        image: newPostImage || null,
        lessonId: selectedLessonIdForPost || null,
        timestamp: serverTimestamp(),
        reactions: {},
        comments: [],
      };
      await addDoc(collection(db, "posts"), postData);

      setNewPostContent("");
      setNewPostImage(null);
      setSelectedLessonIdForPost(null);
      setPostAnalysis(null);
      setIsPosting(false);
      setShowHashtags(false);

      // Update XP
      await updateDoc(doc(db, "users", user.uid), {
        xp: increment(5),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, "posts");
    }
  };

  const handleToggleReaction = async (postId: string, emoji: string) => {
    if (!user) return;
    const post = posts.find((p) => p.id === postId);
    if (!post) return;

    try {
      const currentlyReacted = post.reactions[emoji]?.includes(user.uid);
      const fieldPath = `reactions.${emoji}`;

      await updateDoc(doc(db, "posts", postId), {
        [fieldPath]: currentlyReacted
          ? arrayRemove(user.uid)
          : arrayUnion(user.uid),
      });

      if (!currentlyReacted && post.authorId !== user.uid) {
        await updateDoc(doc(db, "users", post.authorId), {
          totalReactionsReceived: increment(1),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `posts/${postId}`);
    }
  };

  const handleAddComment = async (postId: string) => {
    if (!newCommentContent.trim() || !user) return;

    try {
      const newComment: Comment = {
        id: Date.now().toString(),
        author: user.name,
        authorId: user.uid,
        content: newCommentContent,
        timestamp: new Date().toLocaleString(),
      };

      await updateDoc(doc(db, "posts", postId), {
        comments: arrayUnion(newComment),
      });

      setNewCommentContent("");
      setActiveCommentPostId(null);

      await updateDoc(doc(db, "users", user.uid), {
        xp: increment(2),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `posts/${postId}`);
    }
  };

  const handleSendMessage = async () => {
    if (!chatInput.trim() || isChatLoading) return;

    const userMessage = { role: "user" as const, text: chatInput };
    setChatHistory((prev) => [...prev, userMessage]);
    setChatInput("");
    setIsChatLoading(true);

    try {
      // Check if it's a search query
      let responseText: string;
      if (
        chatInput.toLowerCase().includes("search") ||
        chatInput.toLowerCase().includes("latest") ||
        chatInput.toLowerCase().includes("current")
      ) {
        responseText = await searchEcoInfo(chatInput);
      } else {
        responseText = await chatWithGemini(chatHistory, chatInput);
      }

      setChatHistory((prev) => [
        ...prev,
        { role: "model", text: responseText },
      ]);

      if (user) {
        await updateDoc(doc(db, "users", user.uid), {
          chatCount: increment(1),
        });
      }
    } catch (error) {
      setChatHistory((prev) => [
        ...prev,
        { role: "model", text: "I'm having trouble connecting right now. 🍃" },
      ]);
    } finally {
      setIsChatLoading(false);
    }
  };

  const checkPasswordStrength = (pwd: string) => {
    setTestPassword(pwd);
    let score = 0;
    if (pwd.length > 8) score++;
    if (/[A-Z]/.test(pwd)) score++;
    if (/[0-9]/.test(pwd)) score++;
    if (/[^A-Za-z0-9]/.test(pwd)) score++;

    let label = "Weak";
    let color = "bg-rose-500";
    if (score === 2) {
      label = "Fair";
      color = "bg-amber-500";
    }
    if (score === 3) {
      label = "Good";
      color = "bg-emerald-400";
    }
    if (score === 4) {
      label = "Strong";
      color = "bg-emerald-600";
    }

    setPasswordStrength({ score, label, color });

    // Level check
    const currentLevelData = PASSWORD_LEVELS[currentPasswordLevel];
    if (currentLevelData && currentLevelData.requirement(pwd)) {
      setIsLevelComplete(true);
    } else {
      setIsLevelComplete(false);
    }
  };

  const handleNextPasswordLevel = async () => {
    if (!isLevelComplete || !user) return;

    if (currentPasswordLevel < PASSWORD_LEVELS.length - 1) {
      setCurrentPasswordLevel((prev) => prev + 1);
      setTestPassword("");
      setIsLevelComplete(false);
      // Award some XP for completing a level
      await updateDoc(doc(db, "users", user.uid), {
        xp: increment(15),
      });
    } else {
      // Completed all levels
      alert("🎉 Congratulations! You've mastered the Password Shield levels!");
      setCurrentPasswordLevel(0);
      setTestPassword("");
      setIsLevelComplete(false);
      await updateDoc(doc(db, "users", user.uid), {
        xp: increment(50),
        badges: arrayUnion("cyber"),
      });
    }
  };

  const handleTrackRecycle = async () => {
    if (!recycledItemName.trim() || !user) return;
    setIsTrackingRecycle(true);
    try {
      await updateDoc(doc(db, "users", user.uid), {
        recycledCount: increment(1),
        xp: increment(10),
      });
      setRecycledItemName("");
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
    } finally {
      setIsTrackingRecycle(false);
    }
  };

  const handleCreateTestAccounts = async () => {
    const testUsers = [
      {
        name: "Teacher Sarah",
        role: "teacher",
        avatar: "https://picsum.photos/seed/sarah/100/100",
      },
      {
        name: "Eco Bob",
        role: "student",
        avatar: "https://picsum.photos/seed/bob/100/100",
      },
      {
        name: "Green Alice",
        role: "student",
        avatar: "https://picsum.photos/seed/alice/100/100",
      },
    ];

    for (const u of testUsers) {
      const uid = `test_${u.name.toLowerCase().replace(" ", "_")}`;
      const newUser: UserProfile = {
        ...GUEST_USER,
        uid,
        name: u.name,
        role: u.role as any,
        avatar: u.avatar,
        createdAt: new Date().toISOString(),
      };
      await userService.createUserProfile(uid, newUser);

      await addDoc(collection(db, "posts"), {
        author: u.name,
        authorId: uid,
        authorRole: u.role,
        avatar: u.avatar,
        content: `Hi everyone! I'm ${u.name} and I'm excited to join Dream Green! 🌿`,
        timestamp: serverTimestamp(),
        reactions: {},
        comments: [],
      });
    }
    alert(
      "Test accounts and posts created! You can now find them in the Social tab.",
    );
  };

  const handleAnalyzePost = async () => {
    if (!newPostContent.trim() || isAnalyzingPost) return;
    setIsAnalyzingPost(true);
    try {
      const analysis = await analyzeEcoPost(newPostContent);
      setPostAnalysis(analysis);
    } catch (error) {
      console.error("Analysis failed", error);
    } finally {
      setIsAnalyzingPost(false);
    }
  };

  const handleSendFriendRequest = async (targetUserId: string) => {
    if (
      !user ||
      user.friends?.includes(targetUserId) ||
      user.friendRequestsSent?.includes(targetUserId) ||
      targetUserId === user.uid
    )
      return;

    try {
      await updateDoc(doc(db, "users", user.uid), {
        friendRequestsSent: arrayUnion(targetUserId),
      });
      await updateDoc(doc(db, "users", targetUserId), {
        friendRequestsReceived: arrayUnion(user.uid),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleAcceptRequest = async (requestId: string) => {
    if (!user) return;
    try {
      await updateDoc(doc(db, "users", user.uid), {
        friends: arrayUnion(requestId),
        friendRequestsReceived: arrayRemove(requestId),
        xp: increment(20),
      });
      await updateDoc(doc(db, "users", requestId), {
        friends: arrayUnion(user.uid),
        friendRequestsSent: arrayRemove(user.uid),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleDeclineRequest = async (requestId: string) => {
    if (!user) return;
    try {
      await updateDoc(doc(db, "users", user.uid), {
        friendRequestsReceived: arrayRemove(requestId),
      });
      await updateDoc(doc(db, "users", requestId), {
        friendRequestsSent: arrayRemove(user.uid),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleAddLesson = async () => {
    if (!newLesson.title || !newLesson.content || !user) return;
    try {
      await contentService.addLesson(newLesson);
      setNewLesson({
        title: "",
        category: "Environment",
        content: "",
        duration: "",
        quizzes: [{ question: "", options: ["", "", "", ""], correctIndex: 0 }],
      });
      setActiveTab(AppTab.LEARN);
    } catch (error) {
      console.error("Error adding lesson:", error);
    }
  };

  const handleAddArticle = async () => {
    if (!newArticle.title || !newArticle.content || !user) return;
    try {
      await contentService.addArticle(newArticle);
      setNewArticle({
        title: "",
        category: "Green",
        snippet: "",
        content: "",
        duration: "",
        icon: "📝",
      });
      setActiveTab(AppTab.LEARN);
    } catch (error) {
      console.error("Error adding article:", error);
    }
  };

  const startCamera = async () => {
    setIsScanning(true);
    setScanResult(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      if (videoRef.current) videoRef.current.srcObject = stream;
    } catch (err) {
      console.error(err);
      setIsScanning(false);
    }
  };

  const captureAndAnalyze = async () => {
    if (!videoRef.current || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const video = videoRef.current;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    ctx?.drawImage(video, 0, 0);
    const dataUrl = canvas.toDataURL("image/jpeg");
    const stream = video.srcObject as MediaStream;
    stream.getTracks().forEach((track) => track.stop());
    setScanResult("Analyzing with Earth-Brain...");
    const result = await analyzeItem(dataUrl);
    setScanResult(result);
    setIsScanning(false);
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setNewPostImage(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const handleOpenSettings = () => {
    if (user) {
      setSettingsName(user.name);
      setSettingsAvatar(user.avatar);
      setShowSettings(true);
    }
  };

  const handleSaveLesson = async (lessonId: string) => {
    if (!user) return;
    const isSaved = user.savedLessonIds?.includes(lessonId);
    try {
      await updateDoc(doc(db, "users", user.uid), {
        savedLessonIds: isSaved ? arrayRemove(lessonId) : arrayUnion(lessonId),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleUpdateGlobalSettings = async (
    updates: Partial<GlobalSettings>,
  ) => {
    if (user?.role !== "admin") return;
    try {
      await updateDoc(doc(db, "globalSettings", "app-config"), updates);
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        "globalSettings/app-config",
      );
    }
  };

  const handleUpdateProfile = async (
    name: string,
    avatar: string,
    role?: "student" | "teacher" | "admin",
  ) => {
    if (!user) return;
    try {
      const updates: any = { name, avatar };
      if (role) updates.role = role;
      await updateDoc(doc(db, "users", user.uid), updates);
      setShowSettings(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleQuizSubmit = async () => {
    if (!activeQuiz || selectedQuizOption === null || !user) return;

    const currentQuiz = activeQuiz.quizzes[currentQuestionIndex];
    const isCorrect = selectedQuizOption === currentQuiz.correctIndex;

    if (isCorrect) {
      setQuizScore((prev) => prev + 1);
      setQuizFeedback({ correct: true, message: "Brilliant! That's correct." });
    } else {
      setQuizFeedback({
        correct: false,
        message: "Not quite right. Keep learning!",
      });
    }
  };

  const handleNextQuestion = async () => {
    if (!activeQuiz || !user) return;

    if (currentQuestionIndex < activeQuiz.quizzes.length - 1) {
      setCurrentQuestionIndex((prev) => prev + 1);
      setSelectedQuizOption(null);
      setQuizFeedback(null);
    } else {
      setQuizCompleted(true);
      const totalQuestions = activeQuiz.quizzes.length;
      const passThreshold = Math.ceil(totalQuestions * 0.6); // 60% to pass

      if (quizScore >= passThreshold) {
        try {
          const isFirstTime = !user.completedLessonIds?.includes(activeQuiz.id);
          const updates: any = {
            xp: increment(isFirstTime ? 100 : 25), // Bonus for first completion
            quizzesPassed: increment(1),
          };

          if (isFirstTime) {
            updates.completedLessonIds = arrayUnion(activeQuiz.id);
            updates.leafPoints = increment(50); // Reward with leaf points too
          }

          // Badge Logic
          const badgesToAdd = [];
          const newQuizzesPassed = (user.quizzesPassed || 0) + 1;

          if (newQuizzesPassed === 3 && !user.badges?.includes("scholar")) {
            badgesToAdd.push("scholar");
          }
          if (
            newQuizzesPassed === 1 &&
            activeQuiz.category === "CyberSecurity" &&
            !user.badges?.includes("cyber")
          ) {
            badgesToAdd.push("cyber");
          }

          const currentCompletedCount = user.completedLessonIds?.length || 0;
          if (
            currentCompletedCount + (isFirstTime ? 1 : 0) === lessons.length &&
            !user.badges?.includes("master")
          ) {
            badgesToAdd.push("master");
          }

          if (badgesToAdd.length > 0) {
            updates.badges = arrayUnion(...badgesToAdd);
          }

          await updateDoc(doc(db, "users", user.uid), updates);
        } catch (error) {
          handleFirestoreError(
            error,
            OperationType.UPDATE,
            `users/${user.uid}`,
          );
        }
      }
    }
  };

  const closeQuiz = () => {
    setActiveQuiz(null);
    setCurrentQuestionIndex(0);
    setSelectedQuizOption(null);
    setQuizFeedback(null);
    setQuizScore(0);
    setQuizCompleted(false);
  };

  const handleAddHashtag = (tag: string) => {
    setNewPostContent((prev) => {
      const trimmed = prev.trim();
      // If tag already exists, maybe remove it or just do nothing
      if (trimmed.includes(tag)) return prev;
      return trimmed ? `${trimmed} ${tag}` : tag;
    });
  };

  const myPosts = posts.filter((post) => user && post.authorId === user.uid);
  const communityPosts = posts
    .filter((post) => {
      if (communityFeedFilter === "explore") return true;
      if (!user) return false;
      return (
        user.friends?.includes(post.authorId) ||
        post.authorId === user.uid ||
        post.authorRole === "teacher"
      );
    })
    .sort((a, b) => {
      if (a.authorRole === "teacher" && b.authorRole !== "teacher") return -1;
      if (a.authorRole !== "teacher" && b.authorRole === "teacher") return 1;
      if (communityFeedFilter === "friends" && followingSort === "top") {
        const aInteractions =
          (a.comments?.length || 0) +
          Object.values(a.reactions || {}).reduce(
            (acc: number, curr: any) => acc + (curr?.length || 0),
            0,
          );
        const bInteractions =
          (b.comments?.length || 0) +
          Object.values(b.reactions || {}).reduce(
            (acc: number, curr: any) => acc + (curr?.length || 0),
            0,
          );
        return bInteractions - aInteractions;
      }
      return 0;
    });

  const [userProfiles, setUserProfiles] = useState<Record<string, UserProfile>>(
    {},
  );
  const [realUserSearchResults, setRealUserSearchResults] = useState<
    UserProfile[]
  >([]);
  const [recommendedUsers, setRecommendedUsers] = useState<UserProfile[]>([]);

  useEffect(() => {
    if (!user) return;
    const q = query(collection(db, "users"), limit(20));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const allUsers = snapshot.docs.map((doc) => doc.data() as UserProfile);
      const recommendations = allUsers
        .filter(
          (u) =>
            u.uid !== user.uid &&
            !user.friends?.includes(u.uid) &&
            !user.friendRequestsSent?.includes(u.uid),
        )
        .slice(0, 5);
      setRecommendedUsers(recommendations);
    });
    return unsubscribe;
  }, [user?.friends, user?.friendRequestsSent]);

  useEffect(() => {
    if (!user) return;

    const fetchProfiles = async () => {
      const uidsToFetch = [
        ...(user.friendRequestsReceived || []),
        ...(user.friends || []),
      ];
      if (uidsToFetch.length === 0) return;

      const profiles: Record<string, UserProfile> = {};
      for (const uid of uidsToFetch) {
        if (!userProfiles[uid]) {
          const docRef = doc(db, "users", uid);
          const docSnap = await getDoc(docRef);
          if (docSnap.exists()) {
            profiles[uid] = docSnap.data() as UserProfile;
          }
        }
      }
      if (Object.keys(profiles).length > 0) {
        setUserProfiles((prev) => ({ ...prev, ...profiles }));
      }
    };

    fetchProfiles();
  }, [user?.friendRequestsReceived, user?.friends]);

  useEffect(() => {
    if (!searchQuery.trim() || !user) {
      setRealUserSearchResults([]);
      return;
    }

    const q = query(collection(db, "users"), orderBy("name"), limit(10));
    // Note: Firestore doesn't support full-text search easily without external services.
    // We'll do a simple prefix search if possible, or just fetch and filter client-side for small datasets.
    const unsubscribe = onSnapshot(q, (snapshot) => {
      if (!user) return;
      const results = snapshot.docs
        .map((doc) => doc.data() as UserProfile)
        .filter(
          (u) =>
            u.name.toLowerCase().includes(searchQuery.toLowerCase()) &&
            u.uid !== user.uid &&
            !user.friends?.includes(u.uid),
        );
      setRealUserSearchResults(results);
    });

    return unsubscribe;
  }, [searchQuery, user]);

  const renderPost = (post: Post) => (
    <div
      key={post.id}
      className={`bg-white dark:bg-zinc-900 rounded-3xl border border-zinc-100 dark:border-zinc-800 space-y-4 shadow-sm animate-in fade-in slide-in-from-bottom-2 ${prefs.compactFeed ? "p-4 scale-[0.98]" : "p-6"}`}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <img
            src={post.avatar}
            className="w-10 h-10 rounded-full bg-zinc-100 object-cover shadow-sm border border-zinc-200 dark:border-zinc-800"
          />
          <div>
            <div className="flex items-center gap-2">
              <h4 className="font-bold text-sm dark:text-zinc-100">
                @{post.author}
              </h4>
              {post.authorRole === "teacher" && (
                <span className="bg-emerald-50 dark:bg-neon-green/10 text-emerald-600 dark:text-neon-green text-[8px] font-black px-2 py-0.5 rounded-full uppercase tracking-widest border border-emerald-100 dark:border-neon-green/20">
                  Teacher
                </span>
              )}
            </div>
            <p className="text-[10px] text-zinc-400 font-bold">
              {post.timestamp}
            </p>
          </div>
        </div>
        {user && post.authorId !== user.uid && (
          <button
            disabled={
              user.friends?.includes(post.authorId) ||
              user.friendRequestsSent?.includes(post.authorId)
            }
            onClick={() => handleSendFriendRequest(post.authorId)}
            className={`text-[10px] font-black px-4 py-1.5 rounded-xl transition-all uppercase tracking-tighter ${
              user.friends?.includes(post.authorId)
                ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-400"
                : "bg-emerald-50 dark:bg-emerald-900/40 text-emerald-600 dark:text-neon-green border border-emerald-100 dark:border-neon-green/30 active:scale-95"
            }`}
          >
            {user.friends?.includes(post.authorId) ? "Friend ✓" : "+ Add"}
          </button>
        )}
      </div>

      {post.content && (
        <p className="text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed font-semibold">
          {post.content}
        </p>
      )}

      {post.lessonId && (
        <div className="bg-zinc-50 dark:bg-zinc-800/50 rounded-3xl p-5 border border-zinc-100 dark:border-zinc-700/30 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-white dark:bg-zinc-900 rounded-2xl flex items-center justify-center text-xl shadow-sm">
              🎓
            </div>
            <div>
              <p className="text-[9px] font-black text-emerald-600 dark:text-neon-green uppercase tracking-widest">
                Shared Lesson
              </p>
              <h5 className="text-sm font-black dark:text-zinc-100">
                {lessons.find((l) => l.id === post.lessonId)?.title ||
                  "Eco Lesson"}
              </h5>
            </div>
          </div>
          <button
            onClick={() => {
              const lesson = lessons.find((l) => l.id === post.lessonId);
              if (lesson) {
                setActiveQuiz(lesson);
                setActiveTab(AppTab.LEARN);
              }
            }}
            className="w-full bg-white dark:bg-zinc-800 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest border border-zinc-200 dark:border-zinc-700 hover:bg-emerald-50 dark:hover:bg-neon-green/10 hover:border-emerald-200 transition-all active:scale-95"
          >
            Start Learning
          </button>
        </div>
      )}

      {post.image && (
        <div className="rounded-2xl overflow-hidden border border-zinc-100 dark:border-zinc-800 shadow-inner">
          <img
            src={post.image}
            alt="Progress"
            className="w-full h-auto object-cover max-h-64"
          />
        </div>
      )}

      {user && (
        <div className="flex flex-wrap gap-2 pt-1 pb-2">
          {["❤️", "🌿", "🔥", "👏", "♻️", "🛡️"].map((emoji) => {
            const uids = post.reactions[emoji] || [];
            const currentlyReacted = uids.includes(user.uid);
            return (
              <button
                key={emoji}
                onClick={() => handleToggleReaction(post.id, emoji)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[10px] font-black transition-all border transform active:scale-90 hover:scale-105 ${
                  currentlyReacted
                    ? "bg-emerald-50 dark:bg-emerald-900/60 border-emerald-200 dark:border-neon-green/50 text-emerald-700 dark:text-neon-green shadow-sm shadow-emerald-200/50"
                    : "bg-zinc-50 dark:bg-zinc-800 border-zinc-100 dark:border-zinc-700 text-zinc-500"
                }`}
              >
                <span
                  className={`${currentlyReacted ? "animate-pulse scale-110" : ""}`}
                >
                  {emoji}
                </span>
                <span className="min-w-[1ch]">{uids.length}</span>
              </button>
            );
          })}
        </div>
      )}

      <div className="border-t border-zinc-50 dark:border-zinc-800 pt-4 space-y-3">
        {post.comments.map((comment) => (
          <div
            key={comment.id}
            className="text-xs bg-zinc-50 dark:bg-zinc-800/50 p-3 rounded-2xl border border-transparent"
          >
            <span className="font-bold text-emerald-700 dark:text-neon-green mr-2">
              @{comment.author}
            </span>
            <span className="text-zinc-600 dark:text-zinc-400 font-medium">
              {comment.content}
            </span>
          </div>
        ))}
        {activeCommentPostId === post.id ? (
          <div className="flex gap-2 animate-in fade-in slide-in-from-bottom-2">
            <input
              autoFocus
              value={newCommentContent}
              onChange={(e) => setNewCommentContent(e.target.value)}
              placeholder="Write a comment..."
              className="flex-1 bg-zinc-50 dark:bg-zinc-800 p-2.5 rounded-xl text-xs outline-none border border-emerald-200 dark:border-neon-green/30 dark:text-zinc-200"
            />
            <button
              onClick={() => handleAddComment(post.id)}
              className="bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 px-4 py-1 rounded-xl text-xs font-black shadow-md"
            >
              Send
            </button>
          </div>
        ) : (
          <button
            onClick={() => setActiveCommentPostId(post.id)}
            className="text-[10px] font-black text-emerald-600 dark:text-emerald-400 flex items-center gap-1 hover:underline transition-all active:scale-95 uppercase tracking-widest"
          >
            <span className="text-sm">💬</span> Add Comment
          </button>
        )}
      </div>
    </div>
  );

  const renderSettingRow = (
    label: string,
    icon: string,
    value: boolean,
    onToggle: () => void,
    description?: string,
  ) => (
    <div className="flex items-center justify-between p-4 bg-zinc-50 dark:bg-zinc-800/40 rounded-[24px] border border-zinc-100 dark:border-zinc-700/20 group hover:border-emerald-200 dark:hover:border-neon-green/20 transition-all">
      <div className="flex items-center gap-4">
        <div className="w-10 h-10 bg-white dark:bg-zinc-800 rounded-2xl flex items-center justify-center text-xl shadow-sm group-hover:scale-110 transition-transform">
          {icon}
        </div>
        <div className="flex flex-col">
          <span className="text-sm font-black text-zinc-800 dark:text-zinc-100 tracking-tight">
            {label}
          </span>
          {description && (
            <span className="text-[9px] font-bold text-zinc-400 uppercase tracking-widest">
              {description}
            </span>
          )}
        </div>
      </div>
      <button
        onClick={onToggle}
        className={`w-12 h-7 rounded-full transition-all relative shadow-inner ${value ? "bg-emerald-500 dark:bg-neon-green" : "bg-zinc-200 dark:bg-zinc-700"}`}
      >
        <div
          className={`absolute top-1 w-5 h-5 rounded-full bg-white shadow-xl transition-all ${value ? "left-6" : "left-1"}`}
        ></div>
      </button>
    </div>
  );

  const renderContent = () => {
    switch (activeTab) {
      case AppTab.HOME:
        return (
          <div className="space-y-6">
            <Header user={user} showStreak={prefs.showStreak} />
            <div className="grid grid-cols-1 gap-5">
              <button
                onClick={() => setActiveTab(AppTab.LEARN)}
                className="bg-emerald-100 dark:bg-emerald-900/20 p-7 rounded-[40px] flex items-center justify-between group transition-all hover:scale-[1.03] shadow-lg shadow-emerald-100/20 dark:shadow-none border border-emerald-50 dark:border-neon-green/10"
              >
                <div className="text-left">
                  <div className="w-12 h-12 bg-white dark:bg-zinc-800 rounded-2xl flex items-center justify-center text-3xl mb-4 shadow-sm group-hover:rotate-6 transition-transform">
                    📚
                  </div>
                  <h3 className="font-black text-2xl text-emerald-800 dark:text-neon-green tracking-tight">
                    Learn
                  </h3>
                  <p className="text-sm text-emerald-600 dark:text-emerald-400/80 font-bold">
                    Master the eco-basics
                  </p>
                </div>
                <div className="bg-white dark:bg-zinc-800 p-3 rounded-2xl shadow-sm group-hover:translate-x-2 transition-transform border border-zinc-100 dark:border-zinc-700">
                  <span className="text-emerald-600 dark:text-neon-green font-black">
                    →
                  </span>
                </div>
              </button>
              <button
                onClick={() => setActiveTab(AppTab.CYBER)}
                className="bg-rose-50 dark:bg-rose-900/20 p-7 rounded-[40px] flex items-center justify-between group transition-all hover:scale-[1.03] shadow-lg shadow-rose-100/20 dark:shadow-none border border-rose-50 dark:border-rose-900/10"
              >
                <div className="text-left">
                  <div className="w-12 h-12 bg-white dark:bg-zinc-800 rounded-2xl flex items-center justify-center text-3xl mb-4 shadow-sm group-hover:rotate-6 transition-transform">
                    🛡️
                  </div>
                  <h3 className="font-black text-2xl text-rose-800 dark:text-rose-400 tracking-tight">
                    Cyber
                  </h3>
                  <p className="text-sm text-rose-600 dark:text-rose-400/80 font-bold">
                    Stay safe in digital world
                  </p>
                </div>
                <div className="bg-white dark:bg-zinc-800 p-3 rounded-2xl shadow-sm group-hover:translate-x-2 transition-transform border border-zinc-100 dark:border-zinc-700">
                  <span className="text-rose-600 dark:text-rose-400 font-black">
                    →
                  </span>
                </div>
              </button>
            </div>
          </div>
        );

      case AppTab.LEARN:
        if (selectedArticle) {
          return (
            <div className="space-y-6 animate-in fade-in slide-in-from-right-4 duration-500">
              <div className="flex items-center gap-4 mb-2">
                <button
                  onClick={() => setSelectedArticle(null)}
                  className="bg-white dark:bg-zinc-900 p-2.5 rounded-xl shadow-sm text-zinc-400 hover:text-emerald-500 transition-all active:scale-90"
                >
                  ←
                </button>
                <h2 className="text-xl font-black tracking-tight dark:text-zinc-100 italic flex-1">
                  Research Insight
                </h2>
                {user &&
                  (user.role === "admin" ||
                    (user.role === "teacher" &&
                      user.uid === selectedArticle.authorId)) && (
                    <button
                      onClick={() => {
                        contentService.deleteArticle(selectedArticle.id);
                        setSelectedArticle(null);
                      }}
                      className="p-2.5 rounded-xl text-rose-500 bg-rose-50 dark:bg-rose-900/30 hover:bg-rose-100 active:scale-90 transition-all"
                    >
                      🗑️
                    </button>
                  )}
              </div>
              <div className="bg-white dark:bg-zinc-900 p-10 rounded-[50px] shadow-2xl border border-zinc-100 dark:border-zinc-800 relative overflow-hidden">
                <div className="absolute top-0 right-0 w-80 h-80 bg-emerald-500/5 rounded-full translate-x-1/3 -translate-y-1/3 blur-3xl"></div>

                <div className="flex items-center gap-6 mb-10 relative z-10">
                  <div className="w-20 h-20 bg-emerald-50 dark:bg-emerald-900/20 rounded-[32px] flex items-center justify-center text-5xl shadow-inner">
                    {selectedArticle.icon}
                  </div>
                  <div className="flex-1">
                    <span className="px-3 py-1 bg-emerald-50 dark:bg-emerald-900/30 rounded-full text-[10px] font-black uppercase tracking-widest text-emerald-600 dark:text-neon-green">
                      {selectedArticle.category}
                    </span>
                    <h3 className="text-3xl font-black dark:text-zinc-100 leading-tight mt-2">
                      {selectedArticle.title}
                    </h3>
                  </div>
                </div>

                <div className="prose dark:prose-invert prose-emerald max-w-none relative z-10">
                  <div className="flex items-center gap-2 mb-8 text-[10px] font-black text-zinc-400 uppercase tracking-widest bg-zinc-50 dark:bg-zinc-800/50 w-fit px-4 py-2 rounded-full border border-zinc-100 dark:border-zinc-800">
                    <span className="text-emerald-500">⏳</span>{" "}
                    {selectedArticle.duration} reading time
                  </div>
                  <p className="text-zinc-600 dark:text-zinc-300 text-lg leading-relaxed font-semibold whitespace-pre-wrap">
                    {selectedArticle.content}
                  </p>
                </div>

                <div className="mt-12 pt-8 border-t border-zinc-100 dark:border-zinc-800 relative z-10">
                  <button
                    onClick={() => setSelectedArticle(null)}
                    className="w-full bg-zinc-900 dark:bg-neon-green text-white dark:text-zinc-900 py-6 rounded-3xl font-black text-sm shadow-xl active:scale-95 transition-all uppercase tracking-widest"
                  >
                    Mark as Read <span>✨</span>
                  </button>
                </div>
              </div>
            </div>
          );
        }

        if (selectedLesson) {
          return (
            <div className="space-y-6 animate-in fade-in slide-in-from-right-4 duration-500">
              <div className="flex items-center gap-4 mb-2">
                <button
                  onClick={() => setSelectedLesson(null)}
                  className="bg-white dark:bg-zinc-900 p-2.5 rounded-xl shadow-sm text-zinc-400 hover:text-emerald-500 transition-all active:scale-90"
                >
                  ←
                </button>
                <h2 className="text-xl font-black tracking-tight dark:text-zinc-100 italic flex-1">
                  Course Material
                </h2>
                {user &&
                  (user.role === "admin" ||
                    (user.role === "teacher" &&
                      user.uid === selectedLesson.teacherId)) && (
                    <button
                      onClick={() => {
                        contentService.deleteLesson(selectedLesson.id);
                        setSelectedLesson(null);
                      }}
                      className="p-2.5 rounded-xl text-rose-500 bg-rose-50 dark:bg-rose-900/30 hover:bg-rose-100 active:scale-90 transition-all"
                    >
                      🗑️
                    </button>
                  )}
                {user && (
                  <button
                    onClick={() => handleSaveLesson(selectedLesson.id)}
                    className={`p-2.5 rounded-xl shadow-sm transition-all active:scale-90 ${user.savedLessonIds?.includes(selectedLesson.id) ? "bg-emerald-50 dark:bg-emerald-900/30 text-emerald-500" : "bg-white dark:bg-zinc-900 text-zinc-300"}`}
                  >
                    {user.savedLessonIds?.includes(selectedLesson.id)
                      ? "💾"
                      : "🔖"}
                  </button>
                )}
              </div>
              <div className="bg-white dark:bg-zinc-900 p-8 rounded-[40px] shadow-xl border border-zinc-100 dark:border-zinc-800 relative overflow-hidden">
                <div className="absolute top-0 right-0 w-64 h-64 bg-emerald-500/5 rounded-full translate-x-1/2 -translate-y-1/2 blur-3xl"></div>

                <div className="flex items-center justify-between mb-8 relative z-10">
                  <span className="px-4 py-1.5 bg-emerald-50 dark:bg-emerald-900/30 rounded-full text-[10px] font-black uppercase tracking-widest text-emerald-600 dark:text-neon-green">
                    {selectedLesson.category}
                  </span>
                  <span className="text-[10px] font-black text-zinc-300 uppercase">
                    {selectedLesson.duration} mastery time
                  </span>
                </div>

                <h3 className="text-3xl font-black dark:text-zinc-100 leading-tight mb-6 relative z-10">
                  {selectedLesson.title}
                </h3>

                <div className="bg-zinc-50 dark:bg-zinc-800/50 p-6 rounded-[32px] mb-8 relative z-10 border border-zinc-100 dark:border-zinc-800">
                  <p className="text-zinc-700 dark:text-zinc-300 text-lg leading-relaxed font-medium">
                    {selectedLesson.content}
                  </p>
                </div>

                <div className="space-y-4 relative z-10">
                  <button
                    onClick={() => {
                      setActiveQuiz(selectedLesson);
                      setSelectedLesson(null);
                    }}
                    className="w-full bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 py-6 rounded-3xl font-black text-sm shadow-2xl shadow-emerald-500/30 active:scale-95 transition-all uppercase tracking-widest flex items-center justify-center gap-2"
                  >
                    Take Knowledge Check <span>✏️</span>
                  </button>
                  <button
                    onClick={() => setSelectedLesson(null)}
                    className="w-full py-4 text-zinc-400 font-black text-[10px] uppercase tracking-widest hover:text-zinc-600 transition-colors"
                  >
                    Return to Hub
                  </button>
                </div>
              </div>

              <div className="bg-amber-50 dark:bg-amber-900/20 p-6 rounded-[32px] border border-amber-100 dark:border-amber-900/30">
                <p className="text-[10px] font-black text-amber-600 uppercase tracking-widest mb-1">
                  💡 Study Tip
                </p>
                <p className="text-xs text-amber-700 dark:text-amber-400 font-bold leading-relaxed">
                  Focus on the primary concepts mentioned above. The quiz
                  usually covers the impact of these environmental factors!
                </p>
              </div>
            </div>
          );
        }

        return (
          <div className="space-y-6 animate-in fade-in duration-500">
            <div className="flex items-center gap-4 mb-2">
              <button
                onClick={() => setActiveTab(AppTab.HOME)}
                className="bg-white dark:bg-zinc-900 p-2.5 rounded-xl shadow-sm text-zinc-400 hover:text-emerald-500 transition-all active:scale-90"
              >
                ←
              </button>
              <h2 className="text-3xl font-black tracking-tight dark:text-zinc-100 flex-1">
                Learn Hub
              </h2>
              {user && (user.role === "teacher" || user.role === "admin") && (
                <button
                  onClick={() => setActiveTab(AppTab.TEACHER)}
                  className="bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 px-4 py-2.5 rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-lg active:scale-95 transition-all"
                >
                  + Create
                </button>
              )}
            </div>

            {/* Progress Overview */}
            {user && (
              <div className="bg-white dark:bg-zinc-900 p-6 rounded-[32px] border border-zinc-100 dark:border-zinc-800 shadow-sm">
                <div className="flex justify-between items-end mb-3">
                  <div>
                    <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mb-1">
                      Learning Progress
                    </p>
                    <p className="text-xl font-black dark:text-zinc-100">
                      {user.completedLessonIds?.length || 0} / {lessons.length}{" "}
                      Lessons
                    </p>
                  </div>
                  <p className="text-emerald-500 dark:text-neon-green font-black text-sm">
                    {Math.round(
                      ((user.completedLessonIds?.length || 0) /
                        lessons.length) *
                        100,
                    )}
                    %
                  </p>
                </div>
                <div className="h-3 bg-zinc-100 dark:bg-zinc-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 dark:bg-neon-green transition-all duration-1000 ease-out"
                    style={{
                      width: `${((user.completedLessonIds?.length || 0) / lessons.length) * 100}%`,
                    }}
                  ></div>
                </div>
              </div>
            )}

            {/* Search & Suggestions */}
            <div className="space-y-4">
              <div className="relative">
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search lessons or topics..."
                  className="w-full bg-white dark:bg-zinc-900 p-5 pl-14 rounded-[30px] border border-zinc-100 dark:border-zinc-800 text-sm font-bold dark:text-white outline-none focus:ring-4 focus:ring-emerald-500/10 transition-all shadow-sm"
                />
                <span className="absolute left-6 top-1/2 -translate-y-1/2 text-zinc-400 text-xl">
                  🔍
                </span>
              </div>

              {/* Continue Learning Prompt */}
              {user &&
                (user.completedLessonIds?.length || 0) < lessons.length && (
                  <div className="bg-gradient-to-br from-emerald-500 to-teal-600 dark:from-neon-green dark:to-emerald-500 p-6 rounded-[40px] shadow-xl relative overflow-hidden group">
                    <div className="absolute top-0 right-0 w-32 h-32 bg-white/10 rounded-full -translate-y-1/2 translate-x-1/2 blur-2xl group-hover:scale-150 transition-transform duration-1000"></div>
                    <div className="relative z-10 flex items-center justify-between gap-4">
                      <div className="flex-1">
                        <p className="text-[10px] font-black text-white/70 dark:text-emerald-950/70 uppercase tracking-widest mb-1">
                          Next up for you
                        </p>
                        <h3 className="text-xl font-black text-white dark:text-emerald-950 leading-tight">
                          {lessons.find(
                            (l) => !user.completedLessonIds?.includes(l.id),
                          )?.title || "Finish strong!"}
                        </h3>
                        <button
                          onClick={() => {
                            const next = lessons.find(
                              (l) => !user.completedLessonIds?.includes(l.id),
                            );
                            if (next) setSelectedLesson(next);
                          }}
                          className="mt-4 bg-white dark:bg-zinc-950 text-emerald-600 dark:text-neon-green px-6 py-2.5 rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-xl active:scale-95 transition-all"
                        >
                          Resume →
                        </button>
                      </div>
                      <div className="w-20 h-20 bg-white/20 dark:bg-emerald-950/10 rounded-[28px] flex items-center justify-center text-4xl shadow-inner backdrop-blur-sm">
                        📖
                      </div>
                    </div>
                  </div>
                )}
            </div>

            <div className="bg-white/80 dark:bg-zinc-900/60 p-1.5 rounded-[28px] flex border border-zinc-200/50 dark:border-zinc-800 shadow-sm backdrop-blur-sm sticky top-0 z-40">
              <button
                onClick={() => {
                  setLearnHubFilter("quizzes");
                  setSearchTerm("");
                }}
                className={`flex-1 py-3 text-[10px] font-black uppercase tracking-widest rounded-[20px] transition-all ${learnHubFilter === "quizzes" ? "bg-white dark:bg-zinc-800 text-emerald-600 dark:text-neon-green shadow-lg" : "text-zinc-400 hover:text-zinc-600"}`}
              >
                📝 Quizzes
              </button>
              <button
                onClick={() => {
                  setLearnHubFilter("reading");
                  setSearchTerm("");
                }}
                className={`flex-1 py-3 text-[10px] font-black uppercase tracking-widest rounded-[20px] transition-all ${learnHubFilter === "reading" ? "bg-white dark:bg-zinc-900 text-emerald-600 dark:text-neon-green shadow-lg" : "text-zinc-400 hover:text-zinc-600"}`}
              >
                📚 Articles
              </button>
              <button
                onClick={() => {
                  setLearnHubFilter("saved");
                  setSearchTerm("");
                }}
                className={`flex-1 py-3 text-[10px] font-black uppercase tracking-widest rounded-[20px] transition-all ${learnHubFilter === "saved" ? "bg-white dark:bg-zinc-900 text-emerald-600 dark:text-neon-green shadow-lg" : "text-zinc-400 hover:text-zinc-600"}`}
              >
                💾 Saved
              </button>
            </div>

            {/* Filter Content */}
            {learnHubFilter === "quizzes" && (
              <div className="flex gap-2 overflow-x-auto pb-2 no-scrollbar">
                {["all", "Environment", "CyberSecurity"].map((cat) => (
                  <button
                    key={cat}
                    onClick={() => setLessonCategoryFilter(cat as any)}
                    className={`px-4 py-2 rounded-full text-[9px] font-black uppercase tracking-widest transition-all whitespace-nowrap border ${
                      lessonCategoryFilter === cat
                        ? "bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 border-transparent shadow-md"
                        : "bg-white dark:bg-zinc-900 text-zinc-400 border-zinc-100 dark:border-zinc-800 hover:border-emerald-200"
                    }`}
                  >
                    {cat === "all" ? "All Topics" : cat}
                  </button>
                ))}
              </div>
            )}

            {learnHubFilter === "quizzes" ? (
              <div className="space-y-6">
                {lessons
                  .filter(
                    (l) =>
                      lessonCategoryFilter === "all" ||
                      l.category === lessonCategoryFilter,
                  )
                  .filter(
                    (l) =>
                      l.title
                        .toLowerCase()
                        .includes(searchTerm.toLowerCase()) ||
                      l.content
                        .toLowerCase()
                        .includes(searchTerm.toLowerCase()),
                  )
                  .filter(
                    (l) =>
                      l.status === "approved" ||
                      (user &&
                        (user.role === "admin" ||
                          (user.role === "teacher" &&
                            user.uid === l.teacherId))),
                  )
                  .map((lesson) => {
                    const isSaved =
                      user?.savedLessonIds?.includes(lesson.id) || false;
                    const isCompleted =
                      user?.completedLessonIds?.includes(lesson.id) || false;
                    return (
                      <div
                        key={lesson.id}
                        className={`bg-white dark:bg-zinc-900 p-8 rounded-[40px] shadow-sm border transition-all relative group ${isCompleted ? "border-emerald-500/30 bg-emerald-50/10" : "border-zinc-100 dark:border-zinc-800 hover:border-emerald-200 dark:hover:border-neon-green/30"}`}
                      >
                        <div className="absolute top-8 right-8 flex gap-2">
                          {isCompleted && (
                            <div className="bg-emerald-500 text-white p-2 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center gap-1 shadow-lg shadow-emerald-500/20">
                              <span>✓</span> Done
                            </div>
                          )}
                          {user &&
                            (user.role === "admin" ||
                              (user.role === "teacher" &&
                                user.uid === lesson.teacherId)) && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  contentService.deleteLesson(lesson.id);
                                }}
                                className="p-2 rounded-xl text-rose-500 bg-rose-50 dark:bg-rose-900/30 hover:bg-rose-100 active:scale-90 transition-all"
                              >
                                🗑️
                              </button>
                            )}
                          <button
                            onClick={() => handleSaveLesson(lesson.id)}
                            className={`p-2 rounded-xl transition-all active:scale-90 ${isSaved ? "text-emerald-500 bg-emerald-50 dark:bg-neon-green/10" : "text-zinc-300 hover:text-zinc-400"}`}
                          >
                            {isSaved ? "💾" : "🔖"}
                          </button>
                        </div>
                        <div className="flex justify-between items-start mb-6 pr-24">
                          <span className="px-4 py-1.5 bg-emerald-50 dark:bg-emerald-900/30 rounded-full text-[10px] font-black uppercase tracking-widest text-emerald-600 dark:text-neon-green">
                            {lesson.category}
                          </span>
                          <span className="text-[10px] font-black text-zinc-300 uppercase">
                            {lesson.duration} read
                          </span>
                        </div>
                        <h3 className="text-2xl font-black mb-4 dark:text-zinc-100 leading-tight">
                          {lesson.title}
                        </h3>
                        <p className="text-zinc-600 dark:text-zinc-400 text-sm leading-relaxed mb-8 font-medium line-clamp-2">
                          {lesson.content}
                        </p>
                        <button
                          onClick={() => setSelectedLesson(lesson)}
                          className={`w-full py-5 rounded-3xl font-black text-sm shadow-xl active:scale-95 transition-all uppercase tracking-widest ${isCompleted ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-400 shadow-none" : "bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 shadow-emerald-500/20"}`}
                        >
                          {isCompleted ? "Retake Material" : "Open Lesson"}
                        </button>
                      </div>
                    );
                  })}
                {lessons
                  .filter(
                    (l) =>
                      lessonCategoryFilter === "all" ||
                      l.category === lessonCategoryFilter,
                  )
                  .filter(
                    (l) =>
                      l.title
                        .toLowerCase()
                        .includes(searchTerm.toLowerCase()) ||
                      l.content
                        .toLowerCase()
                        .includes(searchTerm.toLowerCase()),
                  ).length === 0 && (
                  <div className="text-center py-20 px-10">
                    <p className="text-4xl mb-4 opacity-20">🔎</p>
                    <p className="text-zinc-400 font-bold">
                      No results found for "{searchTerm}"
                    </p>
                  </div>
                )}
              </div>
            ) : learnHubFilter === "reading" ? (
              <div className="grid grid-cols-1 gap-5">
                {articles
                  .filter(
                    (a) =>
                      a.title
                        .toLowerCase()
                        .includes(searchTerm.toLowerCase()) ||
                      a.snippet
                        .toLowerCase()
                        .includes(searchTerm.toLowerCase()),
                  )
                  .filter(
                    (a) =>
                      a.status === "approved" ||
                      (user &&
                        (user.role === "admin" ||
                          (user.role === "teacher" &&
                            user.uid === a.authorId))),
                  )
                  .map((article) => (
                    <button
                      key={article.id}
                      onClick={() => setSelectedArticle(article)}
                      className="bg-white dark:bg-zinc-900 p-6 rounded-[32px] border border-zinc-100 dark:border-zinc-800 text-left hover:border-emerald-400 dark:hover:border-neon-green/50 transition-all shadow-sm active:scale-[0.98] group"
                    >
                      <div className="flex gap-4">
                        <div className="w-16 h-16 bg-zinc-50 dark:bg-zinc-800 rounded-2xl flex items-center justify-center text-3xl shadow-inner group-hover:scale-110 transition-transform">
                          {article.icon}
                        </div>
                        <div className="flex-1">
                          <div className="flex justify-between items-start">
                            <span className="text-[9px] font-black uppercase tracking-widest text-zinc-400 group-hover:text-emerald-500 dark:group-hover:text-neon-green transition-colors">
                              {article.category}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-[9px] font-black uppercase text-zinc-300">
                                {article.duration}
                              </span>
                              {user &&
                                (user.role === "admin" ||
                                  (user.role === "teacher" &&
                                    user.uid === article.authorId)) && (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      contentService.deleteArticle(article.id);
                                    }}
                                    className="p-1 rounded-md text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-900/30 active:scale-90 transition-all opacity-0 group-hover:opacity-100"
                                  >
                                    🗑️
                                  </button>
                                )}
                            </div>
                          </div>
                          <h3 className="font-black text-lg dark:text-zinc-100 tracking-tight leading-tight mt-1">
                            {article.title}
                          </h3>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400 font-medium mt-2 line-clamp-2">
                            {article.snippet}
                          </p>
                          <div className="flex justify-end mt-3">
                            <span className="text-[10px] font-black text-emerald-600 dark:text-neon-green uppercase tracking-widest group-hover:translate-x-1 transition-transform flex items-center gap-1">
                              Read More <span>→</span>
                            </span>
                          </div>
                        </div>
                      </div>
                    </button>
                  ))}
              </div>
            ) : (
              <div className="space-y-6">
                <div className="flex items-center gap-3 px-2">
                  <span className="text-2xl">💾</span>
                  <h3 className="text-xl font-black dark:text-zinc-100">
                    Saved for Offline
                  </h3>
                </div>
                {lessons
                  .filter((l) => user.savedLessonIds?.includes(l.id))
                  .filter(
                    (l) =>
                      l.title
                        .toLowerCase()
                        .includes(searchTerm.toLowerCase()) ||
                      l.content
                        .toLowerCase()
                        .includes(searchTerm.toLowerCase()),
                  ).length > 0 ? (
                  lessons
                    .filter((l) => user.savedLessonIds?.includes(l.id))
                    .filter(
                      (l) =>
                        l.title
                          .toLowerCase()
                          .includes(searchTerm.toLowerCase()) ||
                        l.content
                          .toLowerCase()
                          .includes(searchTerm.toLowerCase()),
                    )
                    .map((lesson) => {
                      const isCompleted = user.completedLessonIds?.includes(
                        lesson.id,
                      );
                      return (
                        <div
                          key={lesson.id}
                          className={`bg-white dark:bg-zinc-900 p-8 rounded-[40px] shadow-sm border relative ${isCompleted ? "border-emerald-500/30 bg-emerald-50/10" : "border-zinc-100 dark:border-zinc-800"}`}
                        >
                          <div className="absolute top-8 right-8 flex gap-2">
                            {isCompleted && (
                              <div className="bg-emerald-500 text-white p-2 rounded-xl text-[10px] font-black uppercase tracking-widest flex items-center gap-1 shadow-lg shadow-emerald-500/20">
                                <span>✓</span> Done
                              </div>
                            )}
                            {(user.role === "admin" ||
                              (user.role === "teacher" &&
                                user.id === lesson.teacherId)) && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  contentService.deleteLesson(lesson.id);
                                }}
                                className="p-2 rounded-xl text-rose-500 bg-rose-50 dark:bg-rose-900/30 hover:bg-rose-100 active:scale-90 transition-all"
                              >
                                🗑️
                              </button>
                            )}
                            <button
                              onClick={() => handleSaveLesson(lesson.id)}
                              className="p-2 rounded-xl text-emerald-500 bg-emerald-50 dark:bg-neon-green/10 active:scale-90 transition-all"
                            >
                              💾
                            </button>
                          </div>
                          <div className="flex justify-between items-start mb-6 pr-24">
                            <span className="px-4 py-1.5 bg-emerald-50 dark:bg-emerald-900/30 rounded-full text-[10px] font-black uppercase tracking-widest text-emerald-600 dark:text-neon-green">
                              {lesson.category}
                            </span>
                            <span className="text-[10px] font-black text-zinc-300 uppercase">
                              {lesson.duration} read
                            </span>
                          </div>
                          <h3 className="text-2xl font-black mb-4 dark:text-zinc-100 leading-tight">
                            {lesson.title}
                          </h3>
                          <p className="text-zinc-600 dark:text-zinc-400 text-sm leading-relaxed mb-8 font-medium line-clamp-2">
                            {lesson.content}
                          </p>
                          <button
                            onClick={() => setSelectedLesson(lesson)}
                            className={`w-full py-5 rounded-3xl font-black text-sm shadow-xl active:scale-95 transition-all uppercase tracking-widest ${isCompleted ? "bg-zinc-100 dark:bg-zinc-800 text-zinc-400 shadow-none" : "bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 shadow-emerald-500/20"}`}
                          >
                            {isCompleted ? "Retake Material" : "Open Lesson"}
                          </button>
                        </div>
                      );
                    })
                ) : (
                  <div className="text-center py-20 bg-zinc-50 dark:bg-zinc-800/50 rounded-[40px] border-4 border-dashed border-zinc-100 dark:border-zinc-800">
                    <p className="text-5xl mb-4 opacity-20">🔖</p>
                    <p className="text-zinc-400 font-bold text-sm">
                      {searchTerm
                        ? `No saved lessons match "${searchTerm}"`
                        : "No saved lessons yet."}
                    </p>
                    <button
                      onClick={() => {
                        setLearnHubFilter("quizzes");
                        setSearchTerm("");
                      }}
                      className="mt-4 text-emerald-500 font-black text-[10px] uppercase tracking-widest"
                    >
                      Browse Lessons
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        );

      case AppTab.CYBER:
        const currentLevelData = PASSWORD_LEVELS[currentPasswordLevel];
        return (
          <div className="space-y-6 animate-in fade-in duration-500">
            <div className="flex items-center gap-4 mb-2">
              <button
                onClick={() => setActiveTab(AppTab.HOME)}
                className="bg-white dark:bg-zinc-900 p-2.5 rounded-xl shadow-sm text-zinc-400 hover:text-rose-500 transition-all active:scale-90"
              >
                ←
              </button>
              <h2 className="text-3xl font-black tracking-tight dark:text-zinc-100">
                Cyber Safe
              </h2>
            </div>

            <div className="bg-white dark:bg-zinc-900 p-8 rounded-[40px] shadow-sm border border-zinc-100 dark:border-zinc-800 space-y-6">
              <div className="flex justify-between items-start">
                <div className="w-14 h-14 bg-rose-50 dark:bg-rose-900/20 rounded-2xl flex items-center justify-center text-3xl">
                  🛡️
                </div>
                <div className="text-right">
                  <p className="text-[10px] font-black text-rose-500 uppercase tracking-widest">
                    Level
                  </p>
                  <p className="text-2xl font-black text-zinc-800 dark:text-zinc-100">
                    {currentPasswordLevel + 1}
                    <span className="text-zinc-300 dark:text-zinc-700">
                      /{PASSWORD_LEVELS.length}
                    </span>
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="font-black text-2xl text-rose-500 leading-tight">
                  {currentLevelData.title}
                </h3>
                <p className="text-sm text-zinc-500 font-medium leading-relaxed">
                  {currentLevelData.description}
                </p>
              </div>

              <div className="space-y-4">
                <div className="relative">
                  <input
                    type="text"
                    value={testPassword}
                    onChange={(e) => checkPasswordStrength(e.target.value)}
                    placeholder="Type your password..."
                    className={`w-full bg-zinc-50 dark:bg-zinc-800 p-5 rounded-3xl outline-none border-2 transition-all text-sm dark:text-zinc-100 font-mono ${isLevelComplete ? "border-emerald-500 bg-emerald-50/30 dark:bg-emerald-900/10" : "border-transparent focus:border-rose-300 dark:focus:border-rose-500"}`}
                  />
                  {isLevelComplete && (
                    <div className="absolute right-5 top-1/2 -translate-y-1/2 text-emerald-500 animate-in zoom-in duration-300">
                      <svg
                        className="w-6 h-6"
                        fill="none"
                        stroke="currentColor"
                        viewBox="0 0 24 24"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          strokeWidth="3"
                          d="M5 13l4 4L19 7"
                        ></path>
                      </svg>
                    </div>
                  )}
                </div>

                {!isLevelComplete && testPassword && (
                  <p className="text-[10px] font-black text-rose-400 uppercase tracking-widest px-1 animate-pulse">
                    Hint: {currentLevelData.hint}
                  </p>
                )}

                {isLevelComplete && (
                  <button
                    onClick={handleNextPasswordLevel}
                    className="w-full bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 py-5 rounded-[28px] font-black text-xs uppercase tracking-[0.2em] shadow-xl shadow-emerald-500/20 active:scale-95 transition-all animate-in slide-in-from-bottom-2"
                  >
                    {currentPasswordLevel === PASSWORD_LEVELS.length - 1
                      ? "Mastered! Finish Game"
                      : "Next Level →"}
                  </button>
                )}
              </div>
            </div>

            <div className="bg-zinc-50 dark:bg-zinc-900/50 p-6 rounded-[32px] border border-zinc-100 dark:border-zinc-800">
              <h4 className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mb-4">
                Security Tips
              </h4>
              <ul className="space-y-3">
                <li className="flex gap-3 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  <span className="text-rose-500">●</span> Never use personal
                  info like birthdays.
                </li>
                <li className="flex gap-3 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  <span className="text-rose-500">●</span> Use a unique password
                  for every site.
                </li>
                <li className="flex gap-3 text-xs font-medium text-zinc-500 dark:text-zinc-400">
                  <span className="text-rose-500">●</span> Enable 2FA whenever
                  possible.
                </li>
              </ul>
            </div>
          </div>
        );

      case AppTab.SCAN:
        return (
          <div className="space-y-6 flex flex-col items-center text-center animate-in zoom-in duration-700">
            <div className="flex items-center gap-4 w-full mb-2">
              <button
                onClick={() => setActiveTab(AppTab.HOME)}
                className="bg-white dark:bg-zinc-900 p-2.5 rounded-xl shadow-sm text-zinc-400 hover:text-emerald-500 transition-all active:scale-90"
              >
                ←
              </button>
              <h2 className="text-3xl font-black tracking-tight dark:text-zinc-100 flex-1 text-left">
                Eco Scan
              </h2>
            </div>
            <div
              className={`w-full aspect-square bg-zinc-100 dark:bg-zinc-900 rounded-[50px] overflow-hidden relative border-8 border-white dark:border-zinc-800 shadow-2xl transition-all ${isScanning ? "ring-4 ring-emerald-500 dark:ring-neon-green" : ""}`}
            >
              {isScanning ? (
                <>
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <div className="w-4/5 h-4/5 border-2 border-dashed border-emerald-400 dark:border-neon-green/50 rounded-[40px] animate-pulse"></div>
                  </div>
                  <button
                    onClick={captureAndAnalyze}
                    className="absolute bottom-10 left-1/2 -translate-x-1/2 bg-white dark:bg-neon-green text-emerald-600 dark:text-zinc-900 px-10 py-4 rounded-full font-black shadow-2xl active:scale-90 transition-all uppercase tracking-widest text-xs"
                  >
                    Capture Item
                  </button>
                </>
              ) : (
                <div className="flex flex-col items-center justify-center h-full p-10">
                  {scanResult ? (
                    <div className="space-y-6 animate-in slide-in-from-bottom-4">
                      <div className="w-16 h-16 bg-emerald-50 dark:bg-neon-green/20 rounded-2xl flex items-center justify-center text-3xl mx-auto">
                        🤖
                      </div>
                      <p className="text-zinc-700 dark:text-zinc-200 bg-white dark:bg-zinc-800 p-6 rounded-[32px] text-sm font-bold leading-relaxed border border-emerald-100 dark:border-neon-green/20 shadow-sm">
                        {scanResult}
                      </p>
                      <button
                        onClick={startCamera}
                        className="bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 px-10 py-4 rounded-full font-black shadow-lg shadow-emerald-500/20 active:scale-95 transition-all uppercase tracking-widest text-xs"
                      >
                        Scan Another
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="text-8xl mb-8 filter drop-shadow-xl animate-bounce duration-[2000ms]">
                        📷
                      </div>
                      <p className="text-zinc-400 dark:text-emerald-400/60 text-sm mb-10 font-bold uppercase tracking-widest px-4 leading-relaxed">
                        Point your camera at waste to see if it's recyclable or
                        compostable!
                      </p>
                      <button
                        onClick={startCamera}
                        className="bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 px-12 py-5 rounded-[24px] font-black shadow-2xl shadow-emerald-500/30 active:scale-95 transition-all uppercase tracking-widest"
                      >
                        Open Scanner
                      </button>
                    </>
                  )}
                </div>
              )}
              <canvas ref={canvasRef} className="hidden" />
            </div>

            {!isScanning && (
              <div className="w-full bg-white dark:bg-zinc-900 p-8 rounded-[40px] border border-zinc-100 dark:border-zinc-800 shadow-sm space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-1000">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 bg-emerald-50 dark:bg-neon-green/10 rounded-2xl flex items-center justify-center text-2xl">
                    ♻️
                  </div>
                  <div className="text-left">
                    <h3 className="font-black text-xl dark:text-zinc-100 tracking-tight">
                      Manual Tracker
                    </h3>
                    <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                      Log your recycling wins
                    </p>
                  </div>
                </div>

                <div className="space-y-4">
                  <div className="flex gap-2">
                    <input
                      value={recycledItemName}
                      onChange={(e) => setRecycledItemName(e.target.value)}
                      placeholder="What did you recycle?"
                      className="flex-1 bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl outline-none border border-transparent focus:border-emerald-200 dark:focus:border-neon-green/30 font-bold text-sm dark:text-zinc-100"
                    />
                    <select
                      value={recycledItemType}
                      onChange={(e) => setRecycledItemType(e.target.value)}
                      className="bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl outline-none border border-transparent font-black text-[10px] uppercase tracking-widest dark:text-zinc-100"
                    >
                      <option>Plastic</option>
                      <option>Paper</option>
                      <option>Glass</option>
                      <option>Metal</option>
                      <option>Other</option>
                    </select>
                  </div>
                  <button
                    onClick={handleTrackRecycle}
                    disabled={isTrackingRecycle || !recycledItemName.trim()}
                    className="w-full bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 py-4 rounded-2xl font-black text-xs uppercase tracking-[0.2em] shadow-xl shadow-emerald-500/20 active:scale-95 transition-all disabled:opacity-50"
                  >
                    {isTrackingRecycle ? "Logging..." : "Log Recycling Win"}
                  </button>
                </div>

                <div className="pt-4 border-t border-zinc-50 dark:border-zinc-800 flex justify-between items-center">
                  <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                    Total Recycled
                  </span>
                  <span className="text-xl font-black text-emerald-600 dark:text-neon-green">
                    {user.recycledCount}
                  </span>
                </div>
              </div>
            )}
          </div>
        );

      case AppTab.ACHIEVEMENTS:
        return (
          <div className="space-y-6 animate-in fade-in duration-500">
            <div className="flex items-center gap-4 mb-2">
              <button
                onClick={() => setActiveTab(AppTab.HOME)}
                className="bg-white dark:bg-zinc-900 p-2.5 rounded-xl shadow-sm text-zinc-400 hover:text-emerald-500 transition-all active:scale-90"
              >
                ←
              </button>
              <h2 className="text-3xl font-black tracking-tight dark:text-zinc-100">
                Achievements
              </h2>
            </div>
            <div className="grid grid-cols-2 gap-5">
              {BADGES.map((badge) => {
                const earned = user.badges?.includes(badge.id);
                let progress = 0;
                let target = 0;

                if (badge.id === "zero") {
                  progress = user.totalActions;
                  target = 5;
                }
                if (badge.id === "cyber") {
                  progress = user.quizzesPassed;
                  target = 1;
                }
                if (badge.id === "defender") {
                  progress = user.streak;
                  target = 7;
                }
                if (badge.id === "recycler") {
                  progress = user.recycledCount;
                  target = 10;
                }
                if (badge.id === "chatty") {
                  progress = user.chatCount;
                  target = 5;
                }
                if (badge.id === "scholar") {
                  progress = user.quizzesPassed;
                  target = 3;
                }
                if (badge.id === "master") {
                  progress = user.completedLessonIds?.length || 0;
                  target = lessons.length;
                }
                if (badge.id === "influencer") {
                  progress = user.totalReactionsReceived;
                  target = 10;
                }

                return (
                  <div
                    key={badge.id}
                    className={`p-8 rounded-[40px] flex flex-col items-center text-center transition-all ${earned ? "bg-white dark:bg-zinc-900 border-2 border-emerald-100 dark:border-neon-green/20 shadow-md" : "bg-zinc-100 dark:bg-zinc-800 opacity-60 grayscale scale-95"}`}
                  >
                    <span className="text-5xl mb-4">{badge.icon}</span>
                    <h3 className="font-black text-sm mb-1 dark:text-zinc-100 tracking-tight">
                      {badge.name}
                    </h3>
                    <p className="text-[10px] font-bold text-zinc-400 uppercase leading-tight mb-3">
                      {badge.desc}
                    </p>
                    {earned ? (
                      <span className="text-[9px] font-black text-emerald-600 dark:text-neon-green bg-emerald-50 dark:bg-neon-green/10 px-3 py-1 rounded-full uppercase tracking-widest">
                        Unlocked
                      </span>
                    ) : target > 0 ? (
                      <div className="w-full space-y-1">
                        <div className="w-full bg-zinc-200 dark:bg-zinc-700 h-1.5 rounded-full overflow-hidden">
                          <div
                            className="bg-emerald-500 h-full transition-all duration-1000"
                            style={{
                              width: `${Math.min(100, (progress / target) * 100)}%`,
                            }}
                          ></div>
                        </div>
                        <p className="text-[8px] font-black text-zinc-400 uppercase tracking-tighter">
                          {progress}/{target}
                        </p>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        );

      case AppTab.PROFILE:
        if (!user) return null;

        return (
          <div className="space-y-8 animate-in fade-in slide-in-from-top-4 duration-700 pb-12">
            <div className="flex items-center gap-4 mb-2">
              <button
                onClick={() => setActiveTab(AppTab.HOME)}
                className="bg-white dark:bg-zinc-900 p-2.5 rounded-xl shadow-sm text-zinc-400 hover:text-emerald-500 transition-all active:scale-90"
              >
                ←
              </button>
              <h2 className="text-3xl font-black tracking-tight dark:text-zinc-100">
                My Profile
              </h2>
            </div>
            <div className="relative flex flex-col items-center pt-10 bg-white dark:bg-zinc-900 rounded-[50px] pb-10 border border-zinc-100 dark:border-zinc-800 transition-all shadow-xl dark:shadow-neon-green/5">
              <button
                onClick={handleOpenSettings}
                className="absolute top-6 right-6 bg-zinc-50 dark:bg-zinc-800 p-3.5 rounded-2xl shadow-sm text-zinc-500 dark:text-neon-green hover:scale-110 active:scale-90 transition-all border border-zinc-100 dark:border-zinc-700 active:rotate-90"
              >
                ⚙️
              </button>

              <div
                className="relative group cursor-pointer mb-6"
                onClick={handleOpenSettings}
              >
                <img
                  src={user.avatar}
                  className="w-28 h-28 rounded-[40px] border-4 border-white dark:border-zinc-800 shadow-2xl object-cover ring-4 ring-emerald-500/10 dark:ring-neon-green/20 group-hover:scale-105 transition-transform"
                />
                <div className="absolute inset-0 bg-black/40 rounded-[40px] flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                  <span className="text-white text-[10px] font-black uppercase tracking-widest">
                    Change
                  </span>
                </div>
              </div>
              <h2 className="text-3xl font-black text-zinc-800 dark:text-zinc-100 tracking-tight">
                @{user.name}
              </h2>
              <p className="text-[10px] text-emerald-600 dark:text-neon-green font-black bg-emerald-50 dark:bg-neon-green/10 px-4 py-2 rounded-full mt-3 mb-10 uppercase tracking-[0.2em] border border-emerald-100/30">
                Dreamer Elite
              </p>

              {(user.role === "teacher" || user.role === "admin") && (
                <button
                  onClick={() => setActiveTab(AppTab.TEACHER)}
                  className="mb-8 bg-zinc-900 dark:bg-neon-green text-white dark:text-zinc-900 px-8 py-4 rounded-3xl font-black text-xs uppercase tracking-[0.2em] shadow-xl active:scale-95 transition-all flex items-center gap-3 border-4 border-white dark:border-zinc-800"
                >
                  <span className="text-xl">🎓</span> Teacher Hub
                </button>
              )}

              <div className="flex gap-4 mt-2 text-center w-full px-10">
                <div
                  className="flex-1 group cursor-pointer"
                  onClick={() => setActiveTab(AppTab.ACHIEVEMENTS)}
                >
                  <p className="text-2xl font-black text-emerald-600 dark:text-neon-green group-hover:scale-110 transition-transform">
                    {user.xp}
                  </p>
                  <p className="text-[9px] font-black text-zinc-400 uppercase tracking-widest underline decoration-dotted">
                    Total XP
                  </p>
                </div>
                <div className="w-px bg-zinc-100 dark:bg-zinc-800"></div>
                <div
                  className="flex-1 group cursor-pointer"
                  onClick={() => setActiveTab(AppTab.ACHIEVEMENTS)}
                >
                  <p className="text-2xl font-black text-rose-500 group-hover:scale-110 transition-transform">
                    {user.streak}
                  </p>
                  <p className="text-[9px] font-black text-zinc-400 uppercase tracking-widest underline decoration-dotted">
                    Streak
                  </p>
                </div>
                <div className="w-px bg-zinc-100 dark:bg-zinc-800"></div>
                <div className="flex-1 group">
                  <p className="text-2xl font-black text-amber-500 group-hover:scale-110 transition-transform">
                    {user.friends?.length || 0}
                  </p>
                  <p className="text-[9px] font-black text-zinc-400 uppercase tracking-widest">
                    Friends
                  </p>
                </div>
              </div>
            </div>

            {/* Learning Progress Card */}
            <div className="bg-emerald-500 dark:bg-neon-green p-8 rounded-[50px] shadow-2xl shadow-emerald-500/20 relative overflow-hidden group">
              <div className="absolute top-0 right-0 w-32 h-32 bg-white/10 rounded-full -translate-y-1/2 translate-x-1/2 blur-2xl group-hover:scale-150 transition-transform duration-1000"></div>
              <div className="relative z-10">
                <div className="flex justify-between items-start mb-6">
                  <div>
                    <p className="text-[10px] font-black text-white/60 dark:text-zinc-900/60 uppercase tracking-[0.2em] mb-1">
                      Learning Journey
                    </p>
                    <h3 className="text-2xl font-black text-white dark:text-zinc-900 tracking-tight">
                      Level {Math.floor(user.xp / 500 + 1)} Explorer
                    </h3>
                  </div>
                  <div className="bg-white/20 dark:bg-zinc-900/20 p-3 rounded-2xl backdrop-blur-md">
                    <span className="text-2xl">🎓</span>
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex justify-between text-[10px] font-black text-white dark:text-zinc-900 uppercase tracking-widest">
                    <span>
                      {user.completedLessonIds?.length || 0} Lessons Mastered
                    </span>
                    <span>
                      {Math.round(
                        ((user.completedLessonIds?.length || 0) /
                          lessons.length) *
                          100,
                      )}
                      %
                    </span>
                  </div>
                  <div className="h-4 bg-white/20 dark:bg-zinc-900/20 rounded-full overflow-hidden p-1">
                    <div
                      className="h-full bg-white dark:bg-zinc-900 rounded-full transition-all duration-1000"
                      style={{
                        width: `${((user.completedLessonIds?.length || 0) / lessons.length) * 100}%`,
                      }}
                    ></div>
                  </div>
                </div>

                <button
                  onClick={() => setActiveTab(AppTab.LEARN)}
                  className="mt-8 w-full bg-white dark:bg-zinc-900 text-emerald-600 dark:text-neon-green py-4 rounded-2xl font-black text-xs uppercase tracking-[0.2em] shadow-xl active:scale-95 transition-all"
                >
                  Continue Learning
                </button>
              </div>
            </div>

            {/* Friends Section */}
            <div className="space-y-4">
              <div className="flex items-center justify-between px-2">
                <h3 className="font-black text-xl text-zinc-800 dark:text-zinc-100 flex items-center gap-2">
                  <span className="text-2xl">👥</span> My Friends
                </h3>
                <button
                  onClick={() => setIsSearchingFriends(true)}
                  className="text-[10px] font-black text-emerald-600 dark:text-neon-green bg-emerald-50 dark:bg-emerald-900/20 px-4 py-1.5 rounded-2xl uppercase tracking-[0.2em] border border-emerald-100 dark:border-neon-green/20"
                >
                  Manage & Find
                </button>
              </div>
              <div className="flex gap-4 overflow-x-auto pb-4 px-2 custom-scrollbar snap-x">
                {user.friends?.length > 0 ? (
                  user.friends.map((friendId) => {
                    const friend = userProfiles[friendId];
                    if (!friend) return null;
                    return (
                      <div
                        key={friendId}
                        className="flex flex-col items-center gap-2 snap-center shrink-0"
                      >
                        <img
                          src={friend.avatar}
                          className="w-16 h-16 rounded-[24px] border-2 border-white dark:border-zinc-800 shadow-lg object-cover ring-2 ring-emerald-500/10 dark:ring-neon-green/20"
                        />
                        <span className="text-[10px] font-black text-zinc-700 dark:text-zinc-300">
                          @{friend.name}
                        </span>
                      </div>
                    );
                  })
                ) : (
                  <div className="flex flex-col items-center justify-center py-6 w-full bg-zinc-50 dark:bg-zinc-900/40 rounded-[32px] border-2 border-dashed border-zinc-200 dark:border-zinc-800">
                    <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest text-center">
                      No friends yet. <br /> Start dreaming together!
                    </p>
                  </div>
                )}
                <button
                  onClick={() => setIsSearchingFriends(true)}
                  className="flex flex-col items-center gap-2 snap-center shrink-0"
                >
                  <div className="w-16 h-16 rounded-[24px] bg-zinc-100 dark:bg-zinc-800 border-2 border-dashed border-zinc-300 dark:border-zinc-700 flex items-center justify-center text-xl text-zinc-400 transition-all hover:bg-zinc-200 dark:hover:bg-zinc-700/50 active:scale-95">
                    +
                  </div>
                  <span className="text-[10px] font-black text-zinc-400 uppercase tracking-tighter">
                    Find
                  </span>
                </button>
              </div>
            </div>

            {/* Friends Manager Overlay */}
            {isSearchingFriends && (
              <div className="fixed inset-0 z-[110] flex items-center justify-center p-6 bg-zinc-950/90 backdrop-blur-xl animate-in fade-in duration-300">
                <div className="bg-white dark:bg-zinc-900 w-full max-w-sm rounded-[50px] overflow-hidden shadow-2xl animate-in zoom-in-95 duration-500 border border-white/10 flex flex-col max-h-[85vh]">
                  <div className="p-10 pb-6 border-b border-zinc-100 dark:border-zinc-800">
                    <div className="flex justify-between items-center mb-6">
                      <h3 className="text-3xl font-black text-zinc-800 dark:text-zinc-100 tracking-tighter">
                        Friends
                      </h3>
                      <button
                        onClick={() => setIsSearchingFriends(false)}
                        className="bg-zinc-50 dark:bg-zinc-800 p-2.5 rounded-xl text-zinc-400 text-sm font-black hover:text-rose-500 transition-colors"
                      >
                        ✕
                      </button>
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={() => setShowRequests(false)}
                        className={`flex-1 py-3 rounded-2xl text-[9px] font-black uppercase tracking-widest transition-all ${!showRequests ? "bg-emerald-500 text-white shadow-lg" : "bg-zinc-50 dark:bg-zinc-800 text-zinc-400"}`}
                      >
                        Search
                      </button>
                      <button
                        onClick={() => setShowRequests(true)}
                        className={`flex-1 py-3 rounded-2xl text-[9px] font-black uppercase tracking-widest transition-all relative ${showRequests ? "bg-emerald-500 text-white shadow-lg" : "bg-zinc-50 dark:bg-zinc-800 text-zinc-400"}`}
                      >
                        Requests
                        {incomingRequests.length > 0 && (
                          <div className="absolute -top-2 -right-2 w-5 h-5 bg-rose-500 text-white text-[8px] rounded-full flex items-center justify-center border-2 border-white dark:border-zinc-900">
                            {incomingRequests.length}
                          </div>
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-10 space-y-8 custom-scrollbar">
                    {showRequests ? (
                      <div className="space-y-6">
                        <div className="space-y-4">
                          <p className="text-[10px] font-black text-emerald-500 uppercase tracking-widest px-2">
                            Incoming Requests
                          </p>
                          {incomingRequests.length > 0 ? (
                            incomingRequests.map((req) => (
                              <div
                                key={req.id}
                                className="bg-zinc-50 dark:bg-zinc-800/50 p-5 rounded-[32px] flex items-center justify-between border border-zinc-100 dark:border-zinc-700/30"
                              >
                                <div className="flex items-center gap-3">
                                  <img
                                    src={req.senderAvatar}
                                    className="w-10 h-10 rounded-2xl object-cover"
                                  />
                                  <div>
                                    <p className="font-black text-sm dark:text-zinc-100">
                                      @{req.senderName}
                                    </p>
                                    <p className="text-[8px] font-bold text-zinc-400 uppercase tracking-widest">
                                      Wants to connect
                                    </p>
                                  </div>
                                </div>
                                <div className="flex gap-2">
                                  <button
                                    onClick={() =>
                                      userService.acceptFriendRequest(
                                        req.id,
                                        user.uid,
                                        req.senderUid,
                                      )
                                    }
                                    className="w-10 h-10 bg-emerald-500 text-white rounded-xl flex items-center justify-center text-sm shadow-lg active:scale-90"
                                  >
                                    ✓
                                  </button>
                                  <button
                                    onClick={() =>
                                      userService.declineFriendRequest(req.id)
                                    }
                                    className="w-10 h-10 bg-rose-100 text-rose-500 rounded-xl flex items-center justify-center text-sm active:scale-90"
                                  >
                                    ✕
                                  </button>
                                </div>
                              </div>
                            ))
                          ) : (
                            <p className="text-[10px] font-bold text-zinc-400 italic text-center py-4">
                              No pending requests.
                            </p>
                          )}
                        </div>

                        <div className="space-y-4 pt-4">
                          <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest px-2">
                            Current Friends
                          </p>
                          {user.friends?.length > 0 ? (
                            user.friends.map((friendId) => {
                              const friend = userProfiles[friendId];
                              if (!friend) return null;
                              return (
                                <div
                                  key={friendId}
                                  className="bg-zinc-50 dark:bg-zinc-800/50 p-4 rounded-[28px] flex items-center justify-between border border-zinc-100 dark:border-zinc-700/30"
                                >
                                  <div className="flex items-center gap-3">
                                    <img
                                      src={friend.avatar}
                                      className="w-10 h-10 rounded-2xl object-cover"
                                    />
                                    <p className="font-black text-sm dark:text-zinc-100">
                                      @{friend.name}
                                    </p>
                                  </div>
                                  <button
                                    onClick={() => {
                                      if (
                                        confirm(
                                          `Remove ${friend.name} from friends?`,
                                        )
                                      ) {
                                        userService.removeFriend(
                                          user.uid,
                                          friendId,
                                        );
                                      }
                                    }}
                                    className="text-[8px] font-black text-rose-400 hover:text-rose-600 uppercase tracking-widest px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-900/10"
                                  >
                                    Remove
                                  </button>
                                </div>
                              );
                            })
                          ) : (
                            <p className="text-[10px] font-bold text-zinc-400 italic text-center py-4">
                              You're on a solo journey.
                            </p>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-6">
                        <div className="relative">
                          <span className="absolute left-5 top-1/2 -translate-y-1/2 opacity-30">
                            🔍
                          </span>
                          <input
                            type="text"
                            placeholder="Find Dreamers..."
                            value={searchQuery}
                            onChange={(e) => {
                              setSearchQuery(e.target.value);
                              handleSearchUsers(e.target.value);
                            }}
                            className="w-full bg-zinc-50 dark:bg-zinc-800 p-5 pl-14 rounded-[32px] outline-none border border-transparent focus:border-emerald-200 dark:focus:border-neon-green/30 font-bold text-sm dark:text-zinc-100"
                          />
                        </div>

                        <div className="space-y-4">
                          {isSearchingUsers ? (
                            <div className="flex justify-center py-10">
                              <div className="w-6 h-6 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin"></div>
                            </div>
                          ) : userSearchResults.length > 0 ? (
                            userSearchResults.map((u) => {
                              const isFriend = user.friends?.includes(u.uid);
                              const isSent = sentRequests.find(
                                (r) =>
                                  r.receiverUid === u.uid &&
                                  r.status === "pending",
                              );
                              const isIncoming = incomingRequests.find(
                                (r) =>
                                  r.senderUid === u.uid &&
                                  r.status === "pending",
                              );

                              return (
                                <div
                                  key={u.uid}
                                  className="bg-white dark:bg-zinc-800 p-5 rounded-[32px] flex items-center justify-between border border-zinc-100 dark:border-zinc-700 shadow-sm"
                                >
                                  <div className="flex items-center gap-3">
                                    <img
                                      src={u.avatar}
                                      className="w-12 h-12 rounded-[20px] object-cover"
                                    />
                                    <div>
                                      <p className="font-black text-sm dark:text-zinc-100">
                                        @{u.name}
                                      </p>
                                      <p className="text-[9px] font-black text-emerald-500 uppercase tracking-widest">
                                        {u.xp} XP
                                      </p>
                                    </div>
                                  </div>

                                  {isFriend ? (
                                    <div className="bg-emerald-50 dark:bg-emerald-900/20 text-emerald-600 dark:text-neon-green px-4 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest">
                                      Friends
                                    </div>
                                  ) : isSent ? (
                                    <button
                                      onClick={() =>
                                        userService.removeFriendRequest(
                                          isSent.id,
                                        )
                                      }
                                      className="bg-amber-50 dark:bg-amber-900/20 text-amber-600 dark:text-amber-400 px-4 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest active:scale-95 transition-all"
                                    >
                                      Pending
                                    </button>
                                  ) : isIncoming ? (
                                    <button
                                      onClick={() => setShowRequests(true)}
                                      className="bg-emerald-500 text-white px-4 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest active:scale-95 transition-all"
                                    >
                                      Accept
                                    </button>
                                  ) : (
                                    <button
                                      onClick={() =>
                                        userService.sendFriendRequest(
                                          user,
                                          u.uid,
                                        )
                                      }
                                      className="bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 px-4 py-2 rounded-xl text-[9px] font-black uppercase tracking-widest active:scale-95 transition-all"
                                    >
                                      Add
                                    </button>
                                  )}
                                </div>
                              );
                            })
                          ) : searchQuery ? (
                            <p className="text-[10px] font-bold text-zinc-400 italic text-center py-10">
                              No heroes found matching that name.
                            </p>
                          ) : (
                            <div className="text-center py-10 space-y-4">
                              <p className="text-4xl">🔎</p>
                              <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">
                                Type a name above to find other Dreamers!
                              </p>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="p-10 pt-0">
                    <button
                      onClick={() => setIsSearchingFriends(false)}
                      className="w-full bg-zinc-800 dark:bg-zinc-700 text-white py-5 rounded-[24px] font-black text-xs shadow-xl active:scale-95 transition-all uppercase tracking-[0.25em]"
                    >
                      Done
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-5 pt-4">
              <div className="flex items-center justify-between px-2">
                <h3 className="font-black text-xl text-zinc-800 dark:text-zinc-100 flex items-center gap-2">
                  <span className="text-2xl">🌱</span> My Posts
                </h3>
                <span className="text-[10px] font-black text-zinc-400 bg-zinc-100 dark:bg-zinc-800 px-4 py-1.5 rounded-2xl uppercase tracking-[0.2em]">
                  {myPosts.length} Shared
                </span>
              </div>

              <div className="space-y-5">
                {myPosts.length > 0 ? (
                  myPosts.map((post) => renderPost(post))
                ) : (
                  <div className="text-center py-20 bg-white/50 dark:bg-zinc-900/50 rounded-[40px] border-4 border-dashed border-zinc-100 dark:border-zinc-800 shadow-inner transition-all group">
                    <p className="text-6xl mb-6 opacity-20 grayscale group-hover:grayscale-0 transition-all duration-700">
                      ✍️
                    </p>
                    <p className="text-zinc-400 dark:text-emerald-400/40 text-sm italic font-black tracking-tight">
                      Your eco-diary is empty.
                    </p>
                    <button
                      onClick={() => setActiveTab(AppTab.COMMUNITY)}
                      className="mt-6 bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 px-8 py-3 rounded-2xl font-black text-[10px] uppercase tracking-[0.2em] shadow-lg hover:scale-110 active:scale-95 transition-all"
                    >
                      Start Posting
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="pt-8 space-y-4">
              <button
                onClick={handleOpenSettings}
                className="w-full bg-white dark:bg-zinc-900 p-6 rounded-[32px] border border-zinc-100 dark:border-zinc-800 flex items-center justify-between group hover:bg-zinc-50 dark:hover:bg-zinc-800/50 transition-all shadow-sm active:scale-95"
              >
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 bg-emerald-50 dark:bg-neon-green/10 rounded-2xl flex items-center justify-center text-2xl group-hover:rotate-12 transition-transform">
                    ⚙️
                  </div>
                  <div className="text-left">
                    <h4 className="font-black text-sm dark:text-zinc-100 tracking-tight">
                      Account Settings
                    </h4>
                    <p className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">
                      Name, Avatar & Preferences
                    </p>
                  </div>
                </div>
                <span className="text-zinc-300 group-hover:translate-x-1 transition-transform">
                  →
                </span>
              </button>
            </div>

            {/* Expanded Settings Overlay */}
            {showSettings && (
              <div className="fixed inset-0 z-[100] flex items-center justify-center p-6 bg-zinc-950/80 backdrop-blur-xl animate-in fade-in duration-500">
                <div className="bg-white dark:bg-zinc-900 w-full max-w-sm rounded-[50px] overflow-hidden shadow-[0_0_60px_-15px_rgba(0,0,0,0.5)] dark:shadow-neon-green/10 animate-in zoom-in-95 duration-500 flex flex-col max-h-[90vh] border border-white/20">
                  <div className="p-10 pb-6 border-b border-zinc-100 dark:border-zinc-800">
                    <div className="flex justify-between items-center mb-2">
                      <h3 className="text-3xl font-black text-zinc-800 dark:text-zinc-100 tracking-tighter">
                        Settings
                      </h3>
                      <button
                        onClick={() => setShowSettings(false)}
                        className="bg-zinc-50 dark:bg-zinc-800 p-2.5 rounded-xl text-zinc-400 text-sm font-black hover:text-rose-500 transition-colors"
                      >
                        ✕
                      </button>
                    </div>
                    <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                      Customize your green experience
                    </p>
                  </div>

                  <div className="flex-1 overflow-y-auto p-10 space-y-10 custom-scrollbar">
                    {/* Identity Section */}
                    <div className="space-y-6">
                      <p className="text-[10px] font-black text-emerald-500 dark:text-neon-green uppercase tracking-[0.25em] px-1">
                        Personal
                      </p>
                      <div className="space-y-4">
                        <div className="bg-zinc-50 dark:bg-zinc-800/40 p-5 rounded-[28px] border border-zinc-100 dark:border-zinc-700/20">
                          <label className="text-[9px] font-black text-zinc-400 uppercase mb-3 block tracking-widest">
                            Username
                          </label>
                          <input
                            type="text"
                            value={settingsName}
                            onChange={(e) => setSettingsName(e.target.value)}
                            className="w-full bg-white dark:bg-zinc-900 p-4 rounded-2xl outline-none border border-zinc-200 dark:border-zinc-700 font-black focus:ring-4 ring-emerald-500/10 dark:ring-neon-green/10 transition-all text-sm dark:text-zinc-100"
                          />
                        </div>
                        <div className="bg-zinc-50 dark:bg-zinc-800/40 p-5 rounded-[28px] border border-zinc-100 dark:border-zinc-700/20">
                          <label className="text-[9px] font-black text-zinc-400 uppercase mb-4 block tracking-widest">
                            Choose Avatar
                          </label>
                          <div className="grid grid-cols-3 gap-3">
                            {AVATAR_OPTIONS.map((opt, idx) => (
                              <button
                                key={idx}
                                onClick={() => setSettingsAvatar(opt)}
                                className={`rounded-2xl overflow-hidden aspect-square border-2 border-transparent transition-all active:scale-90 ${settingsAvatar === opt ? "ring-4 ring-emerald-500 dark:ring-neon-green scale-110" : ""}`}
                              >
                                <img
                                  src={opt}
                                  className="w-full h-full object-cover"
                                  alt=""
                                />
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* App Preferences Section */}
                    <div className="space-y-6">
                      <p className="text-[10px] font-black text-emerald-500 dark:text-neon-green uppercase tracking-[0.25em] px-1">
                        Interface
                      </p>
                      <div className="space-y-3">
                        {renderSettingRow(
                          "Dark Mode",
                          "🌙",
                          isDarkMode,
                          () => setIsDarkMode(!isDarkMode),
                          "Neon green accents",
                        )}
                        {renderSettingRow(
                          "Eco-Mode",
                          "🔋",
                          prefs.ecoMode,
                          () => setPrefs({ ...prefs, ecoMode: !prefs.ecoMode }),
                          "Reduce visual effects",
                        )}
                        {renderSettingRow(
                          "Compact Feed",
                          "📱",
                          prefs.compactFeed,
                          () =>
                            setPrefs({
                              ...prefs,
                              compactFeed: !prefs.compactFeed,
                            }),
                          "Smaller community cards",
                        )}
                        {renderSettingRow(
                          "Sound Effects",
                          "🔊",
                          prefs.soundEffects,
                          () =>
                            setPrefs({
                              ...prefs,
                              soundEffects: !prefs.soundEffects,
                            }),
                          "Passives and clicks",
                        )}
                        {renderSettingRow(
                          "Show Streak",
                          "🔥",
                          prefs.showStreak,
                          () =>
                            setPrefs({
                              ...prefs,
                              showStreak: !prefs.showStreak,
                            }),
                          "Visible in header",
                        )}
                        {renderSettingRow(
                          "Public Profile",
                          "🌍",
                          prefs.publicProfile,
                          () =>
                            setPrefs({
                              ...prefs,
                              publicProfile: !prefs.publicProfile,
                            }),
                          "Let friends see stats",
                        )}
                        {renderSettingRow(
                          "Notifications",
                          "🔔",
                          prefs.notifications,
                          () =>
                            setPrefs({
                              ...prefs,
                              notifications: !prefs.notifications,
                            }),
                          "Push alerts for interactions",
                        )}
                      </div>
                    </div>

                    {/* Role Switcher for Testing */}
                    <div className="space-y-6">
                      <p className="text-[10px] font-black text-amber-500 uppercase tracking-[0.25em] px-1">
                        Developer Tools
                      </p>
                      <div className="bg-amber-50 dark:bg-amber-900/10 p-5 rounded-[28px] border border-amber-100 dark:border-amber-900/20">
                        <label className="text-[9px] font-black text-amber-600 dark:text-amber-400 uppercase mb-4 block tracking-widest">
                          Current Role: {user.role}
                        </label>
                        <div className="grid grid-cols-2 gap-3">
                          <button
                            onClick={() =>
                              handleUpdateProfile(
                                settingsName || user.name,
                                settingsAvatar || user.avatar,
                                "student",
                              )
                            }
                            className={`py-3 rounded-xl text-[9px] font-black uppercase tracking-widest border-2 transition-all ${user.role === "student" ? "bg-amber-500 text-white border-transparent" : "bg-white dark:bg-zinc-800 border-amber-200 text-amber-600"}`}
                          >
                            Student
                          </button>
                          <button
                            onClick={() =>
                              handleUpdateProfile(
                                settingsName || user.name,
                                settingsAvatar || user.avatar,
                                "teacher",
                              )
                            }
                            className={`py-3 rounded-xl text-[9px] font-black uppercase tracking-widest border-2 transition-all ${user.role === "teacher" ? "bg-amber-500 text-white border-transparent" : "bg-white dark:bg-zinc-800 border-amber-200 text-amber-600"}`}
                          >
                            Teacher
                          </button>
                        </div>
                        <button
                          onClick={handleCreateTestAccounts}
                          className="w-full mt-3 py-3 bg-white dark:bg-zinc-800 border-2 border-amber-200 text-amber-600 rounded-xl text-[9px] font-black uppercase tracking-widest hover:bg-amber-50 transition-all active:scale-95"
                        >
                          Seed Test Accounts & Posts
                        </button>
                      </div>
                    </div>

                    {/* Danger Zone */}
                    <div className="space-y-6 pt-6">
                      <p className="text-[10px] font-black text-rose-500/60 uppercase tracking-[0.25em] px-1">
                        Safety
                      </p>
                      <button
                        onClick={handleLogout}
                        className="w-full bg-rose-50 dark:bg-rose-950/20 text-rose-500 p-5 rounded-[28px] font-black text-xs border border-rose-100 dark:border-rose-900/30 active:scale-95 transition-all shadow-sm shadow-rose-100 hover:bg-rose-100 transition-colors mb-4"
                      >
                        Logout
                      </button>
                      <button
                        onClick={() => {
                          console.log(
                            "Account deletion requested. This feature is not yet implemented.",
                          );
                        }}
                        className="w-full bg-rose-50 dark:bg-rose-950/20 text-rose-500 p-5 rounded-[28px] font-black text-xs border border-rose-100 dark:border-rose-900/30 active:scale-95 transition-all shadow-sm shadow-rose-100 hover:bg-rose-100 transition-colors"
                      >
                        Delete All Data
                      </button>
                    </div>
                  </div>

                  <div className="p-10 border-t border-zinc-100 dark:border-zinc-800 bg-zinc-50/30 dark:bg-zinc-900/50">
                    <button
                      onClick={() =>
                        handleUpdateProfile(
                          settingsName || user.name,
                          settingsAvatar || user.avatar,
                        )
                      }
                      className="w-full bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 py-5 rounded-[24px] font-black text-xs shadow-2xl shadow-emerald-500/30 dark:shadow-neon-green/20 active:scale-95 transition-all uppercase tracking-[0.25em]"
                    >
                      Save Preferences
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        );

      case AppTab.COMMUNITY:
        return (
          <div className="space-y-6 animate-in fade-in duration-500">
            <div className="flex items-center gap-4 mb-4">
              <button
                onClick={() => setActiveTab(AppTab.HOME)}
                className="bg-white dark:bg-zinc-900 p-2.5 rounded-xl shadow-sm text-zinc-400 hover:text-emerald-500 transition-all active:scale-90"
              >
                ←
              </button>
              <h2 className="text-3xl font-black tracking-tight dark:text-zinc-100 flex-1">
                Social
              </h2>
              <div className="flex gap-2">
                <button
                  onClick={() => setShowRequests(!showRequests)}
                  className={`relative p-3.5 rounded-2xl shadow-sm transition-all hover:scale-110 active:scale-90 ${showRequests ? "bg-amber-100 text-amber-600 ring-2 ring-amber-300" : "bg-white dark:bg-zinc-900 text-zinc-400 border border-zinc-100 dark:border-zinc-800"}`}
                >
                  ✉️
                  {(user.friendRequestsReceived?.length || 0) > 0 && (
                    <span className="absolute -top-1 -right-1 bg-rose-500 text-white text-[8px] font-black w-4.5 h-4.5 rounded-full flex items-center justify-center border-2 border-white dark:border-zinc-950 animate-bounce">
                      {user.friendRequestsReceived?.length || 0}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => {
                    setIsSearchingFriends(true);
                    setIsPosting(false);
                  }}
                  className="bg-white dark:bg-zinc-900 border border-zinc-100 dark:border-zinc-800 p-3.5 rounded-2xl text-zinc-400 shadow-sm transition-all hover:scale-110 active:scale-90"
                >
                  🔍
                </button>
                <button
                  onClick={() => {
                    setIsPosting(true);
                    setIsSearchingFriends(false);
                  }}
                  className="bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 px-6 py-3.5 rounded-2xl text-[10px] font-black uppercase tracking-widest shadow-xl shadow-emerald-500/20 active:scale-95 transition-all"
                >
                  + Win
                </button>
              </div>
            </div>

            {showRequests && (
              <div className="bg-white dark:bg-zinc-900 rounded-[40px] p-8 border-2 border-amber-300 shadow-[0_20px_50px_-12px_rgba(0,0,0,0.15)] space-y-5 animate-in fade-in zoom-in-95 duration-500 relative z-[60]">
                <div className="flex justify-between items-center">
                  <h3 className="font-black text-xs text-amber-600 uppercase tracking-widest">
                    Friend Requests
                  </h3>
                  <button
                    onClick={() => setShowRequests(false)}
                    className="bg-zinc-50 dark:bg-zinc-800 p-2 rounded-xl text-zinc-400 text-sm font-black"
                  >
                    ✕
                  </button>
                </div>
                <div className="space-y-3">
                  {(user.friendRequestsReceived?.length || 0) > 0 ? (
                    user.friendRequestsReceived.map((id) => {
                      const sender = userProfiles[id] || {
                        name: "Dreamer",
                        avatar: "https://picsum.photos/seed/user/100/100",
                      };
                      return (
                        <div
                          key={id}
                          className="flex items-center justify-between bg-zinc-50 dark:bg-zinc-800/40 p-4 rounded-3xl border border-zinc-100 dark:border-zinc-700/30"
                        >
                          <div className="flex items-center gap-3">
                            <img
                              src={sender.avatar}
                              className="w-10 h-10 rounded-2xl object-cover shadow-sm"
                            />
                            <span className="text-xs font-black text-zinc-700 dark:text-zinc-300">
                              @{sender.name}
                            </span>
                          </div>
                          <div className="flex gap-2">
                            <button
                              onClick={() => handleAcceptRequest(id)}
                              className="bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 px-4 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-tighter shadow-sm active:scale-90 transition-all"
                            >
                              Accept
                            </button>
                            <button
                              onClick={() => handleDeclineRequest(id)}
                              className="bg-zinc-200 dark:bg-zinc-700 text-zinc-600 dark:text-zinc-400 px-4 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-tighter active:scale-90 transition-all"
                            >
                              No
                            </button>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <p className="text-[10px] text-zinc-400 text-center py-8 italic font-bold">
                      No new connections waiting. Go explore! 🌿
                    </p>
                  )}
                </div>
              </div>
            )}

            {isSearchingFriends && (
              <div className="bg-white dark:bg-zinc-900 rounded-[40px] p-8 border-2 border-emerald-400 dark:border-neon-green/50 shadow-2xl space-y-6 animate-in fade-in zoom-in-95 duration-500 relative z-[60]">
                <div className="flex justify-between items-center">
                  <h3 className="font-black text-xs text-emerald-600 dark:text-neon-green uppercase tracking-widest">
                    Discovery
                  </h3>
                  <button
                    onClick={() => setIsSearchingFriends(false)}
                    className="bg-zinc-50 dark:bg-zinc-800 p-2 rounded-xl text-zinc-400 text-sm font-black"
                  >
                    ✕
                  </button>
                </div>
                <div className="relative">
                  <input
                    autoFocus
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Who are you looking for?"
                    className="w-full bg-zinc-50 dark:bg-zinc-800 p-5 pl-14 rounded-3xl outline-none border border-transparent focus:border-emerald-200 dark:focus:border-neon-green/30 font-bold transition-all text-sm dark:text-zinc-100 shadow-inner"
                  />
                  <span className="absolute left-5 top-1/2 -translate-y-1/2 text-zinc-300 text-xl">
                    🔍
                  </span>
                </div>
                <div className="max-h-[250px] overflow-y-auto space-y-3 pr-2 custom-scrollbar">
                  {realUserSearchResults.length > 0 ? (
                    realUserSearchResults.map((u) => {
                      const isSent = user.friendRequestsSent?.includes(u.uid);
                      return (
                        <div
                          key={u.uid}
                          className="flex items-center justify-between bg-zinc-50 dark:bg-zinc-800/40 p-4 rounded-3xl border border-transparent hover:border-zinc-200 dark:hover:border-zinc-700 transition-colors"
                        >
                          <div className="flex items-center gap-4">
                            <img
                              src={u.avatar}
                              className="w-10 h-10 rounded-2xl object-cover shadow-sm"
                            />
                            <span className="text-xs font-black text-zinc-700 dark:text-zinc-200">
                              @{u.name}
                            </span>
                          </div>
                          <button
                            disabled={isSent}
                            onClick={() => handleSendFriendRequest(u.uid)}
                            className={`${isSent ? "bg-zinc-200 dark:bg-zinc-800 text-zinc-400" : "bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 shadow-md shadow-emerald-500/10"} px-5 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-tighter transition-all active:scale-90`}
                          >
                            {isSent ? "Sent" : "Add Friend"}
                          </button>
                        </div>
                      );
                    })
                  ) : (
                    <p className="text-[10px] text-zinc-400 text-center py-10 font-bold uppercase tracking-widest leading-loose">
                      No dreamers found with that name. <br /> Try something
                      else! 🌵
                    </p>
                  )}
                </div>
              </div>
            )}

            {isPosting && (
              <div className="bg-white dark:bg-zinc-900 rounded-[40px] p-8 border-2 border-emerald-500 dark:border-neon-green shadow-2xl space-y-6 animate-in fade-in zoom-in-95 duration-500 relative z-[60]">
                <div className="flex justify-between items-center">
                  <p className="text-xs font-black text-emerald-600 dark:text-neon-green uppercase tracking-widest">
                    Share Your Progress
                  </p>
                  <button
                    onClick={() => {
                      setIsPosting(false);
                      setShowHashtags(false);
                    }}
                    className="text-zinc-300 text-sm font-black hover:text-rose-500"
                  >
                    ✕
                  </button>
                </div>

                <div className="space-y-4">
                  <div className="relative">
                    <textarea
                      value={newPostContent}
                      onChange={(e) => setNewPostContent(e.target.value)}
                      placeholder="I just recycled 5 bottles and walked to the park! 🌿 #ZeroWaste"
                      className="w-full bg-zinc-50 dark:bg-zinc-800 p-6 pt-10 rounded-[32px] outline-none resize-none min-h-[140px] text-sm font-bold border border-transparent focus:border-emerald-200 dark:focus:border-neon-green/30 transition-all shadow-inner dark:text-zinc-100"
                    />
                    <div className="absolute top-4 right-6 flex gap-2">
                      <button
                        onClick={() => setShowHashtags(!showHashtags)}
                        className={`p-2 rounded-xl transition-all ${showHashtags ? "bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900" : "bg-white dark:bg-zinc-700 text-zinc-400"} shadow-sm text-xs`}
                      >
                        #
                      </button>
                    </div>
                  </div>

                  {/* Hashtag Selector Popover-style */}
                  {showHashtags && (
                    <div className="bg-zinc-50 dark:bg-zinc-800/80 p-5 rounded-[28px] border border-emerald-100 dark:border-neon-green/20 animate-in slide-in-from-top-2 duration-300">
                      <div className="flex items-center gap-2 mb-3">
                        <span className="text-sm">🏷️</span>
                        <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                          Suggested Tags
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {POPULAR_HASHTAGS.map((tag) => {
                          const isActive = newPostContent.includes(tag);
                          return (
                            <button
                              key={tag}
                              onClick={() => handleAddHashtag(tag)}
                              className={`px-4 py-2 rounded-2xl text-[10px] font-black transition-all border transform active:scale-95 ${
                                isActive
                                  ? "bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 border-transparent shadow-md"
                                  : "bg-white dark:bg-zinc-700 text-emerald-600 dark:text-neon-green border-zinc-100 dark:border-zinc-600"
                              }`}
                            >
                              {tag}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {newPostImage && (
                    <div className="relative rounded-2xl overflow-hidden border-2 border-emerald-100 dark:border-neon-green/20 shadow-lg group">
                      <img
                        src={newPostImage}
                        alt="Preview"
                        className="w-full h-auto max-h-48 object-cover"
                      />
                      <button
                        onClick={() => setNewPostImage(null)}
                        className="absolute top-3 right-3 bg-rose-500/90 text-white w-8 h-8 rounded-full shadow-lg flex items-center justify-center font-black backdrop-blur-sm"
                      >
                        ✕
                      </button>
                    </div>
                  )}

                  {selectedLessonIdForPost && (
                    <div className="bg-emerald-50 dark:bg-emerald-900/20 p-4 rounded-2xl border border-emerald-200 dark:border-neon-green/30 flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className="text-xl">🎓</span>
                        <div>
                          <p className="text-[8px] font-black text-emerald-600 dark:text-neon-green uppercase tracking-widest">
                            Attached Lesson
                          </p>
                          <p className="text-xs font-bold dark:text-zinc-100">
                            {
                              lessons.find(
                                (l) => l.id === selectedLessonIdForPost,
                              )?.title
                            }
                          </p>
                        </div>
                      </div>
                      <button
                        onClick={() => setSelectedLessonIdForPost(null)}
                        className="text-rose-500 font-black text-xs p-2"
                      >
                        ✕
                      </button>
                    </div>
                  )}

                  {postAnalysis && (
                    <div className="bg-emerald-50 dark:bg-emerald-900/20 p-6 rounded-[32px] border border-emerald-200 dark:border-neon-green/30 space-y-3 animate-in fade-in zoom-in-95">
                      <div className="flex justify-between items-center">
                        <p className="text-[10px] font-black text-emerald-600 dark:text-neon-green uppercase tracking-widest">
                          Leafy's Analysis
                        </p>
                        <div className="flex gap-1">
                          {[...Array(10)].map((_, i) => (
                            <div
                              key={i}
                              className={`w-1.5 h-3 rounded-full ${i < postAnalysis.impactScore ? "bg-emerald-500 dark:bg-neon-green" : "bg-zinc-200 dark:bg-zinc-700"}`}
                            ></div>
                          ))}
                        </div>
                      </div>
                      <p className="text-sm font-bold dark:text-zinc-100 italic">
                        "{postAnalysis.feedback}"
                      </p>
                      <div className="flex items-start gap-2 bg-white/50 dark:bg-zinc-900/50 p-3 rounded-2xl">
                        <span className="text-lg">💡</span>
                        <p className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400 leading-tight">
                          Tip: {postAnalysis.suggestion}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="flex gap-2">
                    <button
                      onClick={handleAnalyzePost}
                      disabled={isAnalyzingPost || !newPostContent.trim()}
                      className="flex-1 bg-emerald-50 dark:bg-emerald-900/40 p-4 rounded-2xl flex items-center justify-center gap-3 text-[10px] font-black uppercase tracking-widest border border-emerald-100 dark:border-neon-green/20 transition-all active:scale-95 text-emerald-600 dark:text-neon-green disabled:opacity-50"
                    >
                      {isAnalyzingPost
                        ? "Analyzing..."
                        : "✨ Analyze with Gemini"}
                    </button>
                    <button
                      onClick={() => fileInputRef.current?.click()}
                      className="flex-1 bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl flex items-center justify-center gap-3 text-[10px] font-black uppercase tracking-widest border border-zinc-100 dark:border-zinc-700 transition-all active:scale-95 text-zinc-500 hover:text-emerald-500 dark:hover:text-neon-green"
                    >
                      <span className="text-lg">📷</span>{" "}
                      {newPostImage ? "Replace Photo" : "Add Photo"}
                    </button>
                    <input
                      type="file"
                      ref={fileInputRef}
                      onChange={handleImageUpload}
                      accept="image/*"
                      className="hidden"
                    />

                    {(user.role === "teacher" || user.role === "admin") && (
                      <div className="relative flex-1">
                        <select
                          value={selectedLessonIdForPost || ""}
                          onChange={(e) =>
                            setSelectedLessonIdForPost(e.target.value || null)
                          }
                          className="w-full appearance-none bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl flex items-center justify-center gap-3 text-[10px] font-black uppercase tracking-widest border border-zinc-100 dark:border-zinc-700 transition-all active:scale-95 text-zinc-500 hover:text-emerald-500 dark:hover:text-neon-green outline-none"
                        >
                          <option value="">🎓 Attach Lesson</option>
                          {lessons.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.title}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    onClick={() => {
                      setIsPosting(false);
                      setNewPostImage(null);
                      setShowHashtags(false);
                      setPostAnalysis(null);
                    }}
                    className="px-6 py-3 text-zinc-400 text-[10px] font-black uppercase tracking-widest hover:text-rose-500 transition-colors"
                  >
                    Discard
                  </button>
                  <button
                    onClick={handleAddPost}
                    className="bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 px-10 py-4 rounded-[20px] text-[10px] font-black uppercase tracking-[0.2em] shadow-xl active:scale-95 transition-all"
                  >
                    Share Win
                  </button>
                </div>
              </div>
            )}

            <div className="bg-white/80 dark:bg-zinc-900/60 p-2 rounded-[32px] flex border border-zinc-200/50 dark:border-zinc-800 shadow-sm backdrop-blur-sm sticky top-0 z-40">
              <button
                onClick={() => setCommunityFeedFilter("explore")}
                className={`flex-1 py-3.5 text-[10px] font-black uppercase tracking-widest rounded-[24px] transition-all ${communityFeedFilter === "explore" ? "bg-white dark:bg-zinc-800 text-emerald-600 dark:text-neon-green shadow-xl ring-1 ring-zinc-100 dark:ring-zinc-700" : "text-zinc-400 hover:text-zinc-600"}`}
              >
                🌍 Explore
              </button>
              <button
                onClick={() => setCommunityFeedFilter("friends")}
                className={`flex-1 py-3.5 text-[10px] font-black uppercase tracking-widest rounded-[24px] transition-all ${communityFeedFilter === "friends" ? "bg-white dark:bg-zinc-800 text-emerald-600 dark:text-neon-green shadow-xl ring-1 ring-zinc-100 dark:ring-zinc-700" : "text-zinc-400 hover:text-zinc-600"}`}
              >
                👥 Following
              </button>
            </div>

            {communityFeedFilter === "friends" && (
              <div className="flex justify-end px-2">
                <div className="bg-zinc-100 dark:bg-zinc-800/80 p-1 rounded-2xl flex border border-zinc-200/50 dark:border-zinc-700 shadow-sm">
                  <button
                    onClick={() => setFollowingSort("recent")}
                    className={`px-4 py-2 text-[9px] font-black uppercase tracking-widest rounded-xl transition-all ${followingSort === "recent" ? "bg-white dark:bg-zinc-700 text-emerald-600 dark:text-neon-green shadow-sm" : "text-zinc-400"}`}
                  >
                    Recent
                  </button>
                  <button
                    onClick={() => setFollowingSort("top")}
                    className={`px-4 py-2 text-[9px] font-black uppercase tracking-widest rounded-xl transition-all ${followingSort === "top" ? "bg-white dark:bg-zinc-700 text-emerald-600 dark:text-neon-green shadow-sm" : "text-zinc-400"}`}
                  >
                    Top Interactions
                  </button>
                </div>
              </div>
            )}

            {recommendedUsers.length > 0 &&
              communityFeedFilter === "friends" && (
                <div className="space-y-4 animate-in fade-in slide-in-from-left-4 duration-700">
                  <div className="flex items-center justify-between px-2">
                    <h3 className="text-xs font-black text-zinc-400 uppercase tracking-widest">
                      Recommended Friends
                    </h3>
                  </div>
                  <div className="flex gap-4 overflow-x-auto pb-4 px-2 custom-scrollbar snap-x">
                    {recommendedUsers.map((u) => (
                      <div
                        key={u.uid}
                        className="bg-white dark:bg-zinc-900 p-4 rounded-[32px] border border-zinc-100 dark:border-zinc-800 flex flex-col items-center gap-3 snap-center shrink-0 w-32 shadow-sm"
                      >
                        <img
                          src={u.avatar}
                          className="w-14 h-14 rounded-2xl object-cover border-2 border-emerald-50 dark:border-neon-green/10"
                        />
                        <span className="text-[10px] font-black text-zinc-700 dark:text-zinc-200 truncate w-full text-center">
                          @{u.name}
                        </span>
                        <button
                          onClick={() => handleSendFriendRequest(u.uid)}
                          className="bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 px-4 py-1.5 rounded-xl text-[9px] font-black uppercase tracking-tighter active:scale-90 transition-all"
                        >
                          + Add
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            <div className="space-y-6">
              {communityPosts.length > 0 ? (
                communityPosts.map((post) => renderPost(post))
              ) : (
                <div className="text-center py-24 px-10 bg-white/40 dark:bg-zinc-900/40 rounded-[50px] border-4 border-dashed border-zinc-100 dark:border-zinc-800 transition-all duration-1000">
                  <p className="text-7xl mb-8 opacity-10 animate-pulse">🍃</p>
                  <p className="text-zinc-400 dark:text-emerald-400/40 text-sm italic font-black tracking-tighter uppercase leading-loose">
                    The garden is waiting for its first seeds.
                  </p>
                  <p className="text-zinc-400 text-[9px] mt-4 font-black uppercase tracking-widest">
                    Connect with friends to see their eco-wins!
                  </p>
                </div>
              )}
            </div>
          </div>
        );

      case AppTab.CHAT:
        return (
          <div className="flex flex-col h-[calc(100vh-180px)] animate-in fade-in duration-500">
            <div className="flex items-center gap-4 mb-6">
              <button
                onClick={() => setActiveTab(AppTab.HOME)}
                className="bg-white dark:bg-zinc-900 p-2.5 rounded-xl shadow-sm text-zinc-400 hover:text-emerald-500 transition-all active:scale-90"
              >
                ←
              </button>
              <div>
                <h2 className="text-3xl font-black tracking-tight dark:text-zinc-100 leading-none">
                  Leafy AI
                </h2>
                <p className="text-[10px] font-black text-emerald-600 dark:text-neon-green uppercase tracking-widest mt-1">
                  Your Eco-Guardian
                </p>
              </div>
            </div>

            <div className="flex-1 bg-white dark:bg-zinc-900 rounded-[40px] border border-zinc-100 dark:border-zinc-800 shadow-sm overflow-hidden flex flex-col">
              <div className="flex-1 overflow-y-auto p-6 space-y-4 custom-scrollbar">
                {chatHistory.length === 0 && (
                  <div className="h-full flex flex-col items-center justify-center text-center space-y-4 opacity-50">
                    <span className="text-6xl">🤖</span>
                    <p className="text-sm font-bold text-zinc-500 max-w-[200px]">
                      Hi ! I'm Leafy from Dream Green. Expand your idea and
                      curiosity with me.
                    </p>
                  </div>
                )}
                {chatHistory.map((msg, idx) => (
                  <div
                    key={idx}
                    className={`flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                  >
                    <div
                      className={`max-w-[85%] p-4 rounded-3xl text-sm font-medium shadow-sm ${
                        msg.role === "user"
                          ? "bg-emerald-500 text-white rounded-tr-none"
                          : "bg-zinc-50 dark:bg-zinc-800 dark:text-zinc-200 rounded-tl-none border border-zinc-100 dark:border-zinc-700"
                      }`}
                    >
                      {msg.text}
                    </div>
                  </div>
                ))}
                {isChatLoading && (
                  <div className="flex justify-start">
                    <div className="bg-zinc-50 dark:bg-zinc-800 p-4 rounded-3xl rounded-tl-none border border-zinc-100 dark:border-zinc-700 flex gap-1">
                      <div className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-bounce"></div>
                      <div className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-bounce [animation-delay:0.2s]"></div>
                      <div className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-bounce [animation-delay:0.4s]"></div>
                    </div>
                  </div>
                )}
              </div>

              <div className="p-4 bg-zinc-50 dark:bg-zinc-800/50 border-t border-zinc-100 dark:border-zinc-800">
                <div className="flex gap-2">
                  <input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleSendMessage()}
                    placeholder="Ask Leafy..."
                    className="flex-1 bg-white dark:bg-zinc-900 p-4 rounded-2xl outline-none border border-transparent focus:border-emerald-200 dark:focus:border-neon-green/30 font-bold text-sm dark:text-zinc-100 shadow-sm"
                  />
                  <button
                    onClick={handleSendMessage}
                    disabled={isChatLoading || !chatInput.trim()}
                    className="bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 w-12 h-12 rounded-2xl flex items-center justify-center shadow-lg active:scale-90 disabled:opacity-50 transition-all"
                  >
                    🚀
                  </button>
                </div>
              </div>
            </div>
          </div>
        );

      case AppTab.TEACHER:
        return (
          <div className="space-y-8 animate-in fade-in duration-500 pb-12">
            <div className="flex items-center gap-4 mb-2">
              <button
                onClick={() => setActiveTab(AppTab.HOME)}
                className="bg-white dark:bg-zinc-900 p-2.5 rounded-xl shadow-sm text-zinc-400 hover:text-emerald-500 transition-all active:scale-90"
              >
                ←
              </button>
              <h2 className="text-3xl font-black tracking-tight dark:text-zinc-100">
                Teacher Hub
              </h2>
            </div>

            <div className="space-y-10">
              {/* Add Lesson Section */}
              <div className="bg-white dark:bg-zinc-900 p-8 rounded-[40px] shadow-sm border border-zinc-100 dark:border-zinc-800 space-y-6">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-emerald-50 dark:bg-emerald-900/30 rounded-2xl flex items-center justify-center text-xl">
                    📝
                  </div>
                  <h3 className="text-xl font-black dark:text-zinc-100">
                    Create New Lesson
                  </h3>
                </div>

                <div className="space-y-4">
                  <input
                    type="text"
                    placeholder="Lesson Title"
                    value={newLesson.title}
                    onChange={(e) =>
                      setNewLesson({ ...newLesson, title: e.target.value })
                    }
                    className="w-full bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl outline-none border border-transparent focus:border-emerald-200 font-bold text-sm dark:text-zinc-100"
                  />
                  <select
                    value={newLesson.category}
                    onChange={(e) =>
                      setNewLesson({
                        ...newLesson,
                        category: e.target.value as any,
                      })
                    }
                    className="w-full bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl outline-none border border-transparent focus:border-emerald-200 font-bold text-sm dark:text-zinc-100"
                  >
                    <option value="Environment">Environment</option>
                    <option value="CyberSecurity">CyberSecurity</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Duration (e.g., 5 min)"
                    value={newLesson.duration}
                    onChange={(e) =>
                      setNewLesson({ ...newLesson, duration: e.target.value })
                    }
                    className="w-full bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl outline-none border border-transparent focus:border-emerald-200 font-bold text-sm dark:text-zinc-100"
                  />
                  <textarea
                    placeholder="Lesson Content"
                    value={newLesson.content}
                    onChange={(e) =>
                      setNewLesson({ ...newLesson, content: e.target.value })
                    }
                    className="w-full bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl outline-none border border-transparent focus:border-emerald-200 font-bold text-sm dark:text-zinc-100 min-h-[120px]"
                  />

                  <div className="space-y-6">
                    <div className="flex items-center justify-between">
                      <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                        Quiz Configuration
                      </p>
                      <button
                        onClick={() =>
                          setNewLesson({
                            ...newLesson,
                            quizzes: [
                              ...newLesson.quizzes,
                              {
                                question: "",
                                options: ["", "", "", ""],
                                correctIndex: 0,
                              },
                            ],
                          })
                        }
                        className="text-[10px] font-black text-emerald-600 uppercase tracking-widest hover:text-emerald-500 transition-colors"
                      >
                        + Add Question
                      </button>
                    </div>

                    {newLesson.quizzes.map((quiz, qIdx) => (
                      <div
                        key={qIdx}
                        className="p-6 bg-zinc-50 dark:bg-zinc-800/50 rounded-3xl border border-zinc-100 dark:border-zinc-700/30 space-y-4 relative group"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-black text-emerald-600 uppercase tracking-widest">
                            Question {qIdx + 1}
                          </span>
                          {newLesson.quizzes.length > 1 && (
                            <button
                              onClick={() => {
                                const newQuizzes = newLesson.quizzes.filter(
                                  (_, i) => i !== qIdx,
                                );
                                setNewLesson({
                                  ...newLesson,
                                  quizzes: newQuizzes,
                                });
                              }}
                              className="text-rose-500 opacity-0 group-hover:opacity-100 transition-opacity"
                            >
                              🗑️
                            </button>
                          )}
                        </div>
                        <input
                          type="text"
                          placeholder="Quiz Question"
                          value={quiz.question}
                          onChange={(e) => {
                            const newQuizzes = [...newLesson.quizzes];
                            newQuizzes[qIdx] = {
                              ...quiz,
                              question: e.target.value,
                            };
                            setNewLesson({ ...newLesson, quizzes: newQuizzes });
                          }}
                          className="w-full bg-white dark:bg-zinc-900 p-4 rounded-2xl outline-none border border-transparent focus:border-emerald-200 font-bold text-sm dark:text-zinc-100"
                        />
                        <div className="grid grid-cols-2 gap-3">
                          {quiz.options.map((opt, oIdx) => (
                            <input
                              key={oIdx}
                              type="text"
                              placeholder={`Option ${oIdx + 1}`}
                              value={opt}
                              onChange={(e) => {
                                const newQuizzes = [...newLesson.quizzes];
                                const newOpts = [...quiz.options];
                                newOpts[oIdx] = e.target.value;
                                newQuizzes[qIdx] = {
                                  ...quiz,
                                  options: newOpts,
                                };
                                setNewLesson({
                                  ...newLesson,
                                  quizzes: newQuizzes,
                                });
                              }}
                              className="w-full bg-white dark:bg-zinc-900 p-3 rounded-xl outline-none border border-transparent focus:border-emerald-200 font-bold text-xs dark:text-zinc-100"
                            />
                          ))}
                        </div>
                        <div className="flex items-center gap-3">
                          <span className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                            Correct Answer:
                          </span>
                          <select
                            value={quiz.correctIndex}
                            onChange={(e) => {
                              const newQuizzes = [...newLesson.quizzes];
                              newQuizzes[qIdx] = {
                                ...quiz,
                                correctIndex: parseInt(e.target.value),
                              };
                              setNewLesson({
                                ...newLesson,
                                quizzes: newQuizzes,
                              });
                            }}
                            className="bg-white dark:bg-zinc-900 p-2 rounded-xl outline-none border border-transparent focus:border-emerald-200 font-bold text-xs dark:text-zinc-100"
                          >
                            {[0, 1, 2, 3].map((i) => (
                              <option key={i} value={i}>
                                Option {i + 1}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    onClick={handleAddLesson}
                    className="w-full bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 py-4 rounded-2xl font-black text-xs shadow-lg uppercase tracking-widest active:scale-95 transition-all"
                  >
                    Publish Lesson
                  </button>
                </div>
              </div>

              {/* Add Article Section */}
              <div className="bg-white dark:bg-zinc-900 p-8 rounded-[40px] shadow-sm border border-zinc-100 dark:border-zinc-800 space-y-6">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 bg-amber-50 dark:bg-amber-900/30 rounded-2xl flex items-center justify-center text-xl">
                    📚
                  </div>
                  <h3 className="text-xl font-black dark:text-zinc-100">
                    Create New Article
                  </h3>
                </div>

                <div className="space-y-4">
                  <input
                    type="text"
                    placeholder="Article Title"
                    value={newArticle.title}
                    onChange={(e) =>
                      setNewArticle({ ...newArticle, title: e.target.value })
                    }
                    className="w-full bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl outline-none border border-transparent focus:border-amber-200 font-bold text-sm dark:text-zinc-100"
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <select
                      value={newArticle.category}
                      onChange={(e) =>
                        setNewArticle({
                          ...newArticle,
                          category: e.target.value as any,
                        })
                      }
                      className="w-full bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl outline-none border border-transparent focus:border-amber-200 font-bold text-sm dark:text-zinc-100"
                    >
                      <option value="Green">Green</option>
                      <option value="Safe">Safe</option>
                      <option value="Lifestyle">Lifestyle</option>
                    </select>
                    <input
                      type="text"
                      placeholder="Icon (e.g., 🌵)"
                      value={newArticle.icon}
                      onChange={(e) =>
                        setNewArticle({ ...newArticle, icon: e.target.value })
                      }
                      className="w-full bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl outline-none border border-transparent focus:border-amber-200 font-bold text-sm dark:text-zinc-100"
                    />
                  </div>
                  <input
                    type="text"
                    placeholder="Duration (e.g., 4 min)"
                    value={newArticle.duration}
                    onChange={(e) =>
                      setNewArticle({ ...newArticle, duration: e.target.value })
                    }
                    className="w-full bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl outline-none border border-transparent focus:border-amber-200 font-bold text-sm dark:text-zinc-100"
                  />
                  <input
                    type="text"
                    placeholder="Short Snippet"
                    value={newArticle.snippet}
                    onChange={(e) =>
                      setNewArticle({ ...newArticle, snippet: e.target.value })
                    }
                    className="w-full bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl outline-none border border-transparent focus:border-amber-200 font-bold text-sm dark:text-zinc-100"
                  />
                  <textarea
                    placeholder="Article Content"
                    value={newArticle.content}
                    onChange={(e) =>
                      setNewArticle({ ...newArticle, content: e.target.value })
                    }
                    className="w-full bg-zinc-50 dark:bg-zinc-800 p-4 rounded-2xl outline-none border border-transparent focus:border-amber-200 font-bold text-sm dark:text-zinc-100 min-h-[120px]"
                  />

                  <button
                    onClick={handleAddArticle}
                    className="w-full bg-amber-500 dark:bg-amber-600 text-white py-4 rounded-2xl font-black text-xs shadow-lg uppercase tracking-widest active:scale-95 transition-all"
                  >
                    Publish Article
                  </button>
                </div>
              </div>
            </div>
          </div>
        );

      case AppTab.ADMIN:
        if (user.role !== "admin" || !globalSettings) return null;
        return (
          <div className="space-y-8 animate-in fade-in duration-500 pb-12">
            <div className="flex items-center gap-4 mb-2">
              <button
                onClick={() => setActiveTab(AppTab.HOME)}
                className="bg-white dark:bg-zinc-900 p-2.5 rounded-xl shadow-sm text-zinc-400 hover:text-emerald-500 transition-all active:scale-90"
              >
                ←
              </button>
              <h2 className="text-3xl font-black tracking-tight dark:text-zinc-100 tracking-tighter">
                Command Center
              </h2>
            </div>

            {/* Stats Overview */}
            <div className="grid grid-cols-2 gap-5">
              <div className="bg-white dark:bg-zinc-900 p-8 rounded-[40px] border-2 border-emerald-100 dark:border-emerald-900/30 shadow-sm relative overflow-hidden group">
                <div className="absolute top-0 right-0 w-24 h-24 bg-emerald-500/5 rounded-full -translate-y-1/2 translate-x-1/2 blur-2xl"></div>
                <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mb-1">
                  Total Dreamers
                </p>
                <p className="text-4xl font-black text-emerald-600 dark:text-neon-green tracking-tighter">
                  {adminStats.totalUsers}
                </p>
                <div className="mt-4 flex items-center gap-2">
                  <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></div>
                  <span className="text-[8px] font-black text-zinc-400 uppercase tracking-widest">
                    Connected Users
                  </span>
                </div>
              </div>
              <div className="bg-white dark:bg-zinc-900 p-8 rounded-[40px] border-2 border-rose-100 dark:border-rose-900/30 shadow-sm relative overflow-hidden group">
                <div className="absolute top-0 right-0 w-24 h-24 bg-rose-500/5 rounded-full -translate-y-1/2 translate-x-1/2 blur-2xl"></div>
                <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mb-1">
                  Shared Wins
                </p>
                <p className="text-4xl font-black text-rose-500 tracking-tighter">
                  {adminStats.totalPosts}
                </p>
                <div className="mt-4 flex items-center gap-2">
                  <div className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-pulse"></div>
                  <span className="text-[8px] font-black text-zinc-400 uppercase tracking-widest">
                    Global Posts
                  </span>
                </div>
              </div>
            </div>

            {/* Content Approval */}
            <div className="bg-white dark:bg-zinc-900 p-8 rounded-[40px] shadow-sm border border-zinc-100 dark:border-zinc-800 space-y-6">
              <div className="flex items-center gap-3 mb-6">
                <div className="w-12 h-12 bg-amber-50 dark:bg-amber-900/40 rounded-2xl flex items-center justify-center text-2xl shadow-inner">
                  ⏳
                </div>
                <h3 className="text-xl font-black dark:text-zinc-100 tracking-tight">
                  Pending Content
                </h3>
              </div>

              <div className="space-y-4">
                <h4 className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                  Pending Lessons
                </h4>
                {lessons.filter((l) => l.status === "pending").length === 0 && (
                  <p className="text-sm font-medium text-zinc-500">
                    No pending lessons.
                  </p>
                )}
                {lessons
                  .filter((l) => l.status === "pending")
                  .map((lesson) => (
                    <div
                      key={lesson.id}
                      className="bg-zinc-50 dark:bg-zinc-800/50 p-4 rounded-2xl border border-zinc-100 dark:border-zinc-700/30 flex justify-between items-center"
                    >
                      <div>
                        <p className="font-bold text-sm dark:text-zinc-100">
                          {lesson.title}
                        </p>
                        <p className="text-xs text-zinc-500">
                          By{" "}
                          {allUsers.find((u) => u.uid === lesson.teacherId)
                            ?.name || "Unknown"}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() =>
                            contentService.updateLessonStatus(
                              lesson.id,
                              "approved",
                            )
                          }
                          className="bg-emerald-500 text-white p-2 rounded-xl text-xs font-bold active:scale-90 transition-all"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => contentService.deleteLesson(lesson.id)}
                          className="bg-rose-500 text-white p-2 rounded-xl text-xs font-bold active:scale-90 transition-all"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}

                <h4 className="text-[10px] font-black text-zinc-400 uppercase tracking-widest mt-6">
                  Pending Articles
                </h4>
                {articles.filter((a) => a.status === "pending").length ===
                  0 && (
                  <p className="text-sm font-medium text-zinc-500">
                    No pending articles.
                  </p>
                )}
                {articles
                  .filter((a) => a.status === "pending")
                  .map((article) => (
                    <div
                      key={article.id}
                      className="bg-zinc-50 dark:bg-zinc-800/50 p-4 rounded-2xl border border-zinc-100 dark:border-zinc-700/30 flex justify-between items-center"
                    >
                      <div>
                        <p className="font-bold text-sm dark:text-zinc-100">
                          {article.title}
                        </p>
                        <p className="text-xs text-zinc-500">
                          By{" "}
                          {allUsers.find((u) => u.uid === article.authorId)
                            ?.name || "Unknown"}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() =>
                            contentService.updateArticleStatus(
                              article.id,
                              "approved",
                            )
                          }
                          className="bg-emerald-500 text-white p-2 rounded-xl text-xs font-bold active:scale-90 transition-all"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() =>
                            contentService.deleteArticle(article.id)
                          }
                          className="bg-rose-500 text-white p-2 rounded-xl text-xs font-bold active:scale-90 transition-all"
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            </div>

            {/* Manage Users */}
            <div className="bg-white dark:bg-zinc-900 p-8 rounded-[40px] shadow-sm border border-zinc-100 dark:border-zinc-800 space-y-6">
              <div className="flex items-center gap-3 mb-6">
                <div className="w-12 h-12 bg-blue-50 dark:bg-blue-900/40 rounded-2xl flex items-center justify-center text-2xl shadow-inner">
                  👥
                </div>
                <h3 className="text-xl font-black dark:text-zinc-100 tracking-tight">
                  Manage Users
                </h3>
              </div>

              <div className="space-y-4 max-h-[400px] overflow-y-auto pr-2 custom-scrollbar">
                {allUsers.map((u) => (
                  <div
                    key={u.uid}
                    className="flex items-center justify-between p-4 bg-zinc-50 dark:bg-zinc-800/50 rounded-2xl border border-zinc-100 dark:border-zinc-700/30"
                  >
                    <div className="flex items-center gap-3">
                      <img
                        src={u.avatar}
                        alt={u.name}
                        className="w-10 h-10 rounded-full bg-zinc-200"
                        referrerPolicy="no-referrer"
                      />
                      <div>
                        <p className="font-bold text-sm dark:text-zinc-100">
                          {u.name}
                        </p>
                        <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                          {u.role}
                        </p>
                      </div>
                    </div>
                    {u.uid !== user.uid && (
                      <select
                        value={u.role}
                        onChange={(e) =>
                          userService.updateUserProfile(u.uid, {
                            role: e.target.value as any,
                          })
                        }
                        className="bg-white dark:bg-zinc-900 p-2 rounded-xl text-xs font-bold outline-none border border-zinc-100 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300"
                      >
                        <option value="student">Student</option>
                        <option value="teacher">Teacher</option>
                        <option value="admin">Admin</option>
                      </select>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Announcement Control */}
            <div className="bg-white dark:bg-zinc-900 p-8 rounded-[40px] shadow-sm border border-zinc-100 dark:border-zinc-800 space-y-6">
              <div className="flex justify-between items-center">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 bg-emerald-50 dark:bg-emerald-900/40 rounded-2xl flex items-center justify-center text-2xl shadow-inner">
                    📢
                  </div>
                  <h3 className="text-xl font-black dark:text-zinc-100 tracking-tight">
                    Announcement
                  </h3>
                </div>
                <button
                  onClick={() =>
                    handleUpdateGlobalSettings({
                      announcement: {
                        ...globalSettings.announcement,
                        active: !globalSettings.announcement.active,
                      },
                    })
                  }
                  className={`w-14 h-7 rounded-full transition-all relative ${globalSettings.announcement.active ? "bg-emerald-500" : "bg-zinc-200 dark:bg-zinc-800 shadow-inner"}`}
                >
                  <div
                    className={`absolute top-1 w-5 h-5 bg-white rounded-full shadow-lg transition-all ${globalSettings.announcement.active ? "left-8" : "left-1"}`}
                  ></div>
                </button>
              </div>

              <div className="space-y-5">
                <div className="bg-zinc-50 dark:bg-zinc-800/50 p-6 rounded-[32px] border border-zinc-100 dark:border-zinc-700/30">
                  <label className="text-[9px] font-black text-zinc-400 uppercase tracking-widest mb-3 block">
                    Display Message
                  </label>
                  <textarea
                    value={globalSettings.announcement.message}
                    onChange={(e) =>
                      handleUpdateGlobalSettings({
                        announcement: {
                          ...globalSettings.announcement,
                          message: e.target.value,
                        },
                      })
                    }
                    placeholder="Type announcement message..."
                    className="w-full bg-white dark:bg-zinc-900 p-5 rounded-2xl outline-none border border-zinc-100 dark:border-zinc-800 font-bold text-sm dark:text-zinc-100 min-h-[100px] shadow-sm focus:ring-4 ring-emerald-500/10"
                  />
                </div>
                <div className="flex gap-2">
                  {(["info", "warning", "success"] as const).map((type) => {
                    const isActive = globalSettings.announcement.type === type;
                    return (
                      <button
                        key={type}
                        onClick={() =>
                          handleUpdateGlobalSettings({
                            announcement: {
                              ...globalSettings.announcement,
                              type,
                            },
                          })
                        }
                        className={`flex-1 py-3.5 rounded-2xl text-[10px] font-black uppercase tracking-[0.2em] border-2 transition-all ${isActive ? "bg-emerald-500 text-white border-transparent shadow-xl" : "bg-white dark:bg-zinc-900 border-zinc-100 dark:border-zinc-800 text-zinc-400"}`}
                      >
                        {type}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Global Eco Goal */}
            <div className="bg-white dark:bg-zinc-900 p-8 rounded-[40px] shadow-sm border border-zinc-100 dark:border-zinc-800 space-y-6">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 bg-amber-50 dark:bg-amber-900/40 rounded-2xl flex items-center justify-center text-2xl shadow-inner">
                  🎯
                </div>
                <h3 className="text-xl font-black dark:text-zinc-100 tracking-tight">
                  Eco Target
                </h3>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="bg-zinc-50 dark:bg-zinc-800/50 p-5 rounded-[32px] border border-zinc-100 dark:border-zinc-700/30">
                  <label className="text-[9px] font-black text-zinc-400 uppercase tracking-widest mb-2 block">
                    Current
                  </label>
                  <input
                    type="number"
                    value={globalSettings.globalEcoGoal.current}
                    onChange={(e) =>
                      handleUpdateGlobalSettings({
                        globalEcoGoal: {
                          ...globalSettings.globalEcoGoal,
                          current: parseInt(e.target.value) || 0,
                        },
                      })
                    }
                    className="w-full bg-white dark:bg-zinc-900 p-3 rounded-xl font-black text-emerald-600 dark:text-neon-green text-lg outline-none border border-transparent focus:border-emerald-200"
                  />
                </div>
                <div className="bg-zinc-50 dark:bg-zinc-800/50 p-5 rounded-[32px] border border-zinc-100 dark:border-zinc-700/30">
                  <label className="text-[9px] font-black text-zinc-400 uppercase tracking-widest mb-2 block">
                    Target
                  </label>
                  <input
                    type="number"
                    value={globalSettings.globalEcoGoal.target}
                    onChange={(e) =>
                      handleUpdateGlobalSettings({
                        globalEcoGoal: {
                          ...globalSettings.globalEcoGoal,
                          target: parseInt(e.target.value) || 0,
                        },
                      })
                    }
                    className="w-full bg-white dark:bg-zinc-900 p-3 rounded-xl font-black text-zinc-500 text-lg outline-none border border-transparent focus:border-emerald-200"
                  />
                </div>
              </div>
            </div>

            <div className="bg-rose-50 dark:bg-rose-900/10 p-10 rounded-[50px] border border-rose-100 dark:border-rose-900/30 space-y-4">
              <div className="flex items-center gap-3 mb-2">
                <div className="w-10 h-10 bg-rose-500 text-white rounded-2xl flex items-center justify-center text-xl">
                  ☣️
                </div>
                <h3 className="text-lg font-black text-rose-500 tracking-tight italic">
                  Zone of Regret
                </h3>
              </div>
              <p className="text-[10px] font-bold text-rose-400 uppercase tracking-widest leading-relaxed">
                Profiles in Sync: {Object.keys(userProfiles).length}
              </p>
              <button
                onClick={() => {
                  setUserProfiles({});
                }}
                className="w-full bg-white dark:bg-zinc-900 text-rose-500 py-4 rounded-3xl text-[10px] font-black uppercase tracking-widest border border-rose-100 dark:border-rose-800 active:scale-95 transition-all shadow-sm shadow-rose-200 hover:bg-rose-500 hover:text-white transition-colors"
              >
                Clear Profile Cache
              </button>
            </div>
          </div>
        );

      default:
        return <div>Tab not found</div>;
    }
  };

  if (!isAuthReady) {
    return (
      <div className="min-h-screen bg-emerald-50 dark:bg-zinc-950 flex items-center justify-center">
        <div className="text-4xl animate-bounce">🌿</div>
      </div>
    );
  }

  if (!isAuthenticated || !user) {
    return (
      <AuthScreen
        onAuthSuccess={(newUser) => {
          setUser(newUser);
          setIsAuthenticated(true);
        }}
      />
    );
  }

  return (
    <ErrorBoundary>
      <Layout
        activeTab={activeTab}
        onTabChange={setActiveTab}
        user={user}
        globalSettings={globalSettings}
      >
        {renderContent()}

        {/* Quiz Modal */}
        {activeQuiz && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center p-6 bg-zinc-950/80 backdrop-blur-xl animate-in fade-in duration-300">
            <div className="bg-white dark:bg-zinc-900 w-full max-w-sm rounded-[50px] overflow-hidden shadow-2xl animate-in zoom-in-95 duration-500 border border-white/20">
              <div className="p-10 pb-6 border-b border-zinc-100 dark:border-zinc-800">
                <div className="flex justify-between items-center mb-2">
                  <h3 className="text-2xl font-black text-zinc-800 dark:text-zinc-100 tracking-tighter">
                    {quizCompleted ? "Quiz Complete!" : "Quiz Time!"}
                  </h3>
                  <button
                    onClick={closeQuiz}
                    className="bg-zinc-50 dark:bg-zinc-800 p-2.5 rounded-xl text-zinc-400 text-sm font-black hover:text-rose-500 transition-colors"
                  >
                    ✕
                  </button>
                </div>
                {!quizCompleted && (
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-black text-emerald-500 dark:text-neon-green uppercase tracking-widest">
                      {activeQuiz.category}
                    </p>
                    <p className="text-[10px] font-black text-zinc-400 uppercase tracking-widest">
                      Question {currentQuestionIndex + 1} of{" "}
                      {activeQuiz.quizzes.length}
                    </p>
                  </div>
                )}
              </div>

              <div className="p-10 space-y-8">
                {quizCompleted ? (
                  <div className="text-center space-y-6 py-4">
                    <div className="text-6xl">
                      {quizScore === activeQuiz.quizzes.length
                        ? "🏆"
                        : quizScore >=
                            Math.ceil(activeQuiz.quizzes.length * 0.6)
                          ? "🌟"
                          : "📚"}
                    </div>
                    <div className="space-y-2">
                      <p className="text-3xl font-black dark:text-zinc-100">
                        {quizScore} / {activeQuiz.quizzes.length}
                      </p>
                      <p className="text-sm font-bold text-zinc-500 dark:text-zinc-400">
                        {quizScore === activeQuiz.quizzes.length
                          ? "Perfect score! You are an Earth Hero!"
                          : quizScore >=
                              Math.ceil(activeQuiz.quizzes.length * 0.6)
                            ? "Great job! You passed the lesson."
                            : "Keep studying! You can do better next time."}
                      </p>
                    </div>
                    {quizScore >=
                      Math.ceil(activeQuiz.quizzes.length * 0.6) && (
                      <div className="bg-emerald-50 dark:bg-emerald-900/20 p-4 rounded-3xl border border-emerald-100 dark:border-neon-green/20">
                        <p className="text-[10px] font-black text-emerald-600 dark:text-neon-green uppercase tracking-widest">
                          + {25 * activeQuiz.quizzes.length} XP Earned
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <p className="text-lg font-black dark:text-zinc-100 leading-tight">
                      {activeQuiz.quizzes[currentQuestionIndex].question}
                    </p>

                    <div className="space-y-3">
                      {activeQuiz.quizzes[currentQuestionIndex].options.map(
                        (option, idx) => (
                          <button
                            key={idx}
                            disabled={quizFeedback !== null}
                            onClick={() => setSelectedQuizOption(idx)}
                            className={`w-full text-left p-5 rounded-3xl border-2 transition-all font-bold text-sm ${
                              selectedQuizOption === idx
                                ? "bg-emerald-50 dark:bg-emerald-900/40 border-emerald-500 dark:border-neon-green text-emerald-700 dark:text-neon-green"
                                : "bg-zinc-50 dark:bg-zinc-800 border-transparent text-zinc-600 dark:text-zinc-400 hover:border-zinc-200 dark:hover:border-zinc-700"
                            }`}
                          >
                            {option}
                          </button>
                        ),
                      )}
                    </div>

                    {quizFeedback && (
                      <div
                        className={`p-5 rounded-3xl border animate-in slide-in-from-top-2 ${quizFeedback.correct ? "bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-neon-green/30 text-emerald-700 dark:text-neon-green" : "bg-rose-50 dark:bg-rose-900/20 border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400"}`}
                      >
                        <p className="text-xs font-black leading-relaxed">
                          {quizFeedback.message}
                        </p>
                      </div>
                    )}
                  </>
                )}
              </div>

              <div className="p-10 pt-0">
                {quizCompleted ? (
                  <button
                    onClick={closeQuiz}
                    className="w-full bg-zinc-800 dark:bg-zinc-700 text-white py-5 rounded-[24px] font-black text-xs shadow-xl active:scale-95 transition-all uppercase tracking-[0.25em]"
                  >
                    Finish
                  </button>
                ) : quizFeedback ? (
                  <button
                    onClick={handleNextQuestion}
                    className="w-full bg-zinc-800 dark:bg-zinc-700 text-white py-5 rounded-[24px] font-black text-xs shadow-xl active:scale-95 transition-all uppercase tracking-[0.25em]"
                  >
                    {currentQuestionIndex < activeQuiz.quizzes.length - 1
                      ? "Next Question"
                      : "See Results"}
                  </button>
                ) : (
                  <button
                    onClick={handleQuizSubmit}
                    disabled={selectedQuizOption === null}
                    className="w-full bg-emerald-500 dark:bg-neon-green text-white dark:text-zinc-900 py-5 rounded-[24px] font-black text-xs shadow-2xl shadow-emerald-500/30 dark:shadow-neon-green/20 active:scale-95 transition-all uppercase tracking-[0.25em] disabled:opacity-50 disabled:grayscale"
                  >
                    Submit Answer
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </Layout>
    </ErrorBoundary>
  );
}
