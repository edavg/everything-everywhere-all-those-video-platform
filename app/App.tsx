import { DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import React from 'react';
import { StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import type { RootStack } from './src/navigation';
import { CreateScreen } from './src/screens/CreateScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { PairScreen } from './src/screens/PairScreen';
import { StickerScreen } from './src/screens/StickerScreen';
import { colors, fonts } from './src/theme';

const Stack = createNativeStackNavigator<RootStack>();

const theme = {
  ...DefaultTheme,
  colors: { ...DefaultTheme.colors, background: colors.bg, card: colors.bg, text: colors.text, primary: colors.text },
};

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <NavigationContainer theme={theme}>
        <Stack.Navigator
          screenOptions={{
            headerShadowVisible: false,
            headerTitle: '',
            headerBackButtonDisplayMode: 'minimal',
            headerTintColor: colors.text,
            headerTitleStyle: { fontFamily: fonts.title },
            contentStyle: { backgroundColor: colors.bg },
          }}
        >
          <Stack.Screen name="Home" component={HomeScreen} options={{ headerShown: false }} />
          {/* iOS 26 activa "volver" deslizando desde cualquier punto y le gana a los
              tramos que se arrastran a la derecha: acá queda solo desde el borde. */}
          <Stack.Screen name="Create" component={CreateScreen} options={{ fullScreenGestureEnabled: false }} />
          <Stack.Screen name="Sticker" component={StickerScreen} />
          <Stack.Screen name="Pair" component={PairScreen} options={{ presentation: 'formSheet', sheetAllowedDetents: [0.75] }} />
        </Stack.Navigator>
      </NavigationContainer>
    </SafeAreaProvider>
  );
}
