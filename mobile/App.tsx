import { StatusBar } from 'expo-status-bar'; // the phone's top bar (time, battery)
import { StyleSheet, Text, View } from 'react-native'; // View = a box, Text = words

// App is the one screen; whatever it returns is what the phone draws
export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>SOSU</Text>
      <StatusBar style="auto" />
    </View>
  );
}

// how the box and the words look
const styles = StyleSheet.create({
  container: {
    flex: 1, // fill the whole screen
    backgroundColor: '#fff', // white background
    alignItems: 'center', // centre left to right
    justifyContent: 'center', // centre top to bottom
  },
  title: {
    fontSize: 48, // big letters
  },
});
