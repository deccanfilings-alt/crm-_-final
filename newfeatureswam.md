Act as a Senior Frontend Engineer specialized in Next.js 16 (App Router), React 19, TypeScript, and Tailwind CSS. 

Generate a frontend React dashboard component named `TimeTracker.tsx` that manages and displays employee shift states (Clocked Out, Clocked In / Active, and On Break).

CONTEXT & REFS:
- The component must integrate with our Supabase database schema which uses a `wam_shifts` table (fields: id, user_id, clock_in, clock_out, status enum ['active', 'paused', 'completed'], total_minutes) and a `wam_breaks` table.
- Use Next.js Server Actions or inline Supabase client transitions to handle backend state changes.
- The UI must look polished, clean, and fit an modern Admin/CRM Dashboard dashboard layout.

CRITICAL REQUIREMENTS:
1. STATE MACHINE INTERFACE:
   - State 1: "Clocked Out" -> Primary action button: "Clock In" (Green button, triggers `clockIn` database mutation).
   - State 2: "Clocked In / Working" -> Displays a running live timer (HH:MM:SS) showing time elapsed since `clock_in`. Action buttons: "Take a Break" (Yellow/Amber button, updates shift status to 'paused' and inserts a break) and "Clock Out" (Red button, updates shift to 'completed').
   - State 3: "On Break" -> Displays a running break timer. Primary action button: "Resume Work" (Blue/Indigo button, updates shift back to 'active' and closes the open break record).

2. UX & UI STYLING:
   - Use strict Tailwind CSS utility classes. Make it a clean, card-based widget suitable for a sidebar or header utility panel.
   - Include visual status indicators (e.g., a pulsating dot: green for working, yellow for break, gray for clocked out).
   - Ensure the layout is responsive, using semantic icons where appropriate (you can use placeholders or Lucide-react if standard).
   - Handle loading states gracefully (disable buttons during ongoing Supabase transitions to prevent double-submissions).

3. ARCHITECTURE:
   - Provide clean TypeScript interfaces for the Shift and Break data objects.
   - Use standard React hooks (`useState`, `useEffect`, `useTransition`) to manage the live tickers cleanly without causing memory leaks or infinite re-renders.

Please output the complete, self-contained TypeScript React component along with necessary Server Action skeletons.
