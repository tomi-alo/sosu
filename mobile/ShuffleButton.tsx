import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { Animated, View, type StyleProp, type ViewStyle } from 'react-native';
import { Springy } from './Motion';

type Props = { on: boolean; colours: [string, string]; off: string; style: StyleProp<ViewStyle>; onPress: () => void };

// turning shuffle on makes the arrows jump into one of your two colours, by chance
export function ShuffleButton({ on, colours, off, style, onPress }: Props) {
  const [pick, setPick] = useState(() => Math.round(Math.random()));
  const scale = useRef(new Animated.Value(1)).current;
  const was = useRef(on);

  useEffect(() => {
    if (on === was.current) return;
    was.current = on;
    if (!on) return;
    setPick(Math.round(Math.random()));
    scale.setValue(0.7);
    Animated.spring(scale, { toValue: 1, useNativeDriver: true, speed: 14, bounciness: 18 }).start();
  }, [on, scale]);

  return (
    <Springy style={style} onPress={() => { Haptics.selectionAsync(); onPress(); }} accessibilityLabel={on ? 'Turn shuffle off' : 'Turn shuffle on'}>
      <View testID={on ? 'shuffle-lit' : undefined}>
        <Animated.View style={{ transform: [{ scale }] }}>
          <Ionicons name="shuffle" size={28} color={on ? colours[pick] : off} />
        </Animated.View>
      </View>
    </Springy>
  );
}
