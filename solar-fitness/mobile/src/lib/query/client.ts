import { QueryClient } from "@tanstack/react-query";

// One shared client so signing in or out can drop everything cached for the
// previous user (the website reloaded the page, which did this by accident).
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});
