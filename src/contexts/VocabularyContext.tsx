import React, { createContext, useContext, useEffect, useState } from 'react';
import { VocabularyWord } from '@/types';
import { loadLocalVocabulary } from '@/database';
import { subscribeToVocabulary } from '@/services/vocabularyService';
import { syncPublicVocabulary } from '@/services/vocabSyncService';

interface VocabularyContextValue {
  words: VocabularyWord[];
  loading: boolean;
  error: string | null;
}

const VocabularyContext = createContext<VocabularyContextValue>({
  words: [],
  loading: true,
  error: null,
});

interface VocabularyProviderProps {
  isAdmin: boolean;
  children: React.ReactNode;
}

export const VocabularyProvider: React.FC<VocabularyProviderProps> = ({
  isAdmin,
  children,
}) => {
  const [words, setWords] = useState<VocabularyWord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    if (!isAdmin) {
      // Public users read from local OTA cache / encoded bundle first, then check for OTA updates
      setLoading(true);
      loadLocalVocabulary()
        .then((loaded) => {
          if (!cancelled) {
            setWords(loaded);
            setError(null);
            setLoading(false);
          }
          return syncPublicVocabulary().catch((syncErr) => {
            console.warn('Background OTA vocabulary sync failed:', syncErr);
            return null;
          });
        })
        .then((updatedWords) => {
          if (!cancelled && updatedWords) {
            setWords(updatedWords);
          }
        })
        .catch((err) => {
          if (!cancelled) {
            console.error('Failed to load local vocabulary:', err);
            setError(err?.message || 'Failed to load vocabulary');
            setLoading(false);
          }
        });

      return () => {
        cancelled = true;
      };
    }

    // Authenticated Admin subscribes to live Cloud Firestore for CMS editing
    setLoading(true);
    const unsubscribe = subscribeToVocabulary(
      (loaded) => {
        if (!cancelled) {
          setWords(loaded);
          setError(null);
          setLoading(false);
        }
      },
      (err) => {
        if (!cancelled) {
          console.error('Firestore admin subscription error:', err);
          setError(err?.message || 'Error connecting to Firestore database');
          setLoading(false);
        }
      }
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [isAdmin]);

  return (
    <VocabularyContext.Provider value={{ words, loading, error }}>
      {children}
    </VocabularyContext.Provider>
  );
};

export const useVocabulary = (): VocabularyContextValue => {
  return useContext(VocabularyContext);
};
