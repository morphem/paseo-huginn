import { useCallback, useRef } from "react";
import { Text, View, type ScrollView as NativeScrollView } from "react-native";
import { StyleSheet } from "react-native-unistyles";
import { ScrollView } from "@/components/ui/scroll-view";
import { useHuginnT } from "./strings";
import { transcriptTail, type DictationTranscript } from "./transcript";

export function DictationTranscriptPanel({ transcript }: { transcript: DictationTranscript }) {
  const t = useHuginnT();
  const scrollRef = useRef<NativeScrollView | null>(null);
  const tail = transcriptTail(transcript);
  const scrollToEnd = useCallback(() => {
    scrollRef.current?.scrollToEnd({ animated: false });
  }, []);
  return (
    <View style={styles.panel} accessibilityLabel={t("overlay.transcript")}>
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        onContentSizeChange={scrollToEnd}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.text} selectable>
          {tail.truncated ? "… " : null}
          {tail.committed}
          <Text style={styles.live}>{tail.live}</Text>
        </Text>
      </ScrollView>
      {transcript.notice ? <Text style={styles.notice}>{transcript.notice}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  // Floats above the composer: the overlay row keeps the composer's height.
  panel: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: "100%",
    marginBottom: theme.spacing[2],
    maxHeight: 180,
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    gap: theme.spacing[1],
    borderRadius: theme.borderRadius.xl,
    borderWidth: theme.borderWidth[1],
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surface1,
    ...theme.shadow.sm,
  },
  scroll: {
    flexGrow: 0,
  },
  text: {
    color: theme.colors.foreground,
    fontSize: theme.fontSize.base,
    lineHeight: theme.fontSize.base * 1.4,
  },
  live: {
    color: theme.colors.foregroundMuted,
  },
  notice: {
    color: theme.colors.foregroundMuted,
    fontSize: theme.fontSize.sm,
  },
}));
