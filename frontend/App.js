import { Platform, View, Pressable, Text, useWindowDimensions } from 'react-native';
import React from 'react';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import AppNavigator from './src/navigation/AppNavigator';
import { AuthProvider } from './src/contexts/AuthContext';
import { LanguageProvider } from './src/contexts/LanguageContext';
import { NotificationProvider } from './src/contexts/NotificationContext';
import { SocketProvider } from './src/contexts/SocketContext';
import { StockProvider } from './src/contexts/StockContext';

export default function App() {
  const { width } = useWindowDimensions();
  const desktop = Platform.OS === 'web' && width >= 1000;
  React.useEffect(() => {
    if (Platform.OS !== 'web') return;
    const style = document.createElement('style');
    style.textContent =
      'html,body,#root{height:100%;height:100dvh;overflow:hidden;background:#edf1f7}input,textarea{font-size:max(16px,1em)}body{-webkit-text-size-adjust:100%;overscroll-behavior:none}';
    document.head.appendChild(style);
    return () => style.remove();
  }, []);
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <LanguageProvider>
          <NotificationProvider>
            <SocketProvider>
              <StockProvider>
                <StatusBar style="auto" />
                {desktop && (
                  <View style={{ flexDirection: 'row', alignSelf: 'center', padding: 16, gap: 30 }}>
                    {[
                      ['HIPO', '/'],
                      ['인물 사전', '/'],
                      ['인물 작성', '/write'],
                      ['발견·기여', '/app?target=hub'],
                    ].map(([title, url]) => (
                      <Pressable
                        key={title}
                        accessibilityRole="link"
                        onPress={() => window.location.assign(url)}
                      >
                        <Text
                          style={{
                            fontSize: 16,
                            fontWeight: '800',
                            color: title === 'HIPO' ? '#2357e7' : '#22364c',
                          }}
                        >
                          {title}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                )}
                <View
                  style={{
                    flex: 1,
                    width: '100%',
                    maxWidth: 720,
                    alignSelf: 'center',
                    overflow: 'hidden',
                    backgroundColor: '#fff',
                  }}
                >
                  <AppNavigator />
                </View>
              </StockProvider>
            </SocketProvider>
          </NotificationProvider>
        </LanguageProvider>
      </AuthProvider>
    </SafeAreaProvider>
  );
}
