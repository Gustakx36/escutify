import {KeyRound} from 'lucide-react-native';
import React, {useState} from 'react';
import {KeyboardAvoidingView, ScrollView, StyleSheet, TextInput, View} from 'react-native';
import LinearGradient from 'react-native-linear-gradient';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {api, extractToken} from '../api/client';
import {Button} from '../components/Button';
import {Logo} from '../components/Common';
import {T} from '../components/T';
import {useSettings} from '../state/settings';
import {fonts, palette, radius} from '../theme';
import {rgba} from '../utils/color';

/** Entrar: só o token (o endereço do servidor já vem no app). */
export function SetupScreen() {
  const insets = useSafeAreaInsets();
  const {accent, connect} = useSettings();
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = extractToken(token);

  const submit = async () => {
    setLoading(true);
    setError(null);
    try {
      const info = await api.check(clean);
      await connect(clean, info.user, info.role);
    } catch (err: any) {
      setError(err.code === 'unauthorized' ? 'Token inválido.' : err.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView style={styles.screen} behavior="height">
      <LinearGradient colors={[rgba(accent.color, 0.25), 'rgba(0,0,0,0)']} style={styles.glow} pointerEvents="none" />
      <ScrollView
        contentContainerStyle={[styles.content, {paddingTop: insets.top + 48, paddingBottom: insets.bottom + 24}]}
        keyboardShouldPersistTaps="handled">
        <View style={styles.brand}>
          <Logo size={180} />
          <T variant="hero" align="center">
            Escutify
          </T>
        </View>

        <View style={styles.form}>
          <View style={[styles.field, error ? {borderColor: palette.danger} : null]}>
            <KeyRound size={18} color={palette.textMuted} />
            <TextInput
              value={token}
              onChangeText={text => {
                setToken(text);
                setError(null);
              }}
              placeholder="Cole seu token de acesso"
              placeholderTextColor={palette.textFaint}
              style={styles.input}
              autoCapitalize="none"
              autoCorrect={false}
              secureTextEntry
              returnKeyType="go"
              onSubmitEditing={submit}
              selectionColor={accent.color}
            />
          </View>
          {error ? (
            <T variant="caption" color={palette.danger}>
              {error}
            </T>
          ) : null}
          <Button title="Entrar" onPress={submit} loading={loading} disabled={clean.length < 16} style={styles.button} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: palette.bg},
  glow: {position: 'absolute', top: 0, left: 0, right: 0, height: 420},
  content: {paddingHorizontal: 24, flexGrow: 1, justifyContent: 'space-between', gap: 32},
  brand: {alignItems: 'center', gap: 10},
  form: {gap: 12},
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 54,
    paddingHorizontal: 16,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: palette.borderStrong,
    backgroundColor: palette.surface,
  },
  input: {flex: 1, color: palette.text, fontFamily: fonts.medium, fontSize: 15, paddingVertical: 0},
  button: {marginTop: 6},
});
