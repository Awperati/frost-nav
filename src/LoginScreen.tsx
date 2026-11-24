import React, { useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { c, font, radius, space, disabledOpacity } from './theme';
import { TOUCH_MIN_DP } from './core/a11y';
import { login } from './auth';
import { loginMessage } from './core/session';

export default function LoginScreen({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const ready = username.length > 0 && password.length > 0 && code.replace(/\s/g, '').length === 6 && !busy;

  async function submit() {
    setBusy(true); setErr('');
    const o = await login(username, password, code);
    setBusy(false);
    if (o.kind === 'ok') { setPassword(''); setCode(''); onDone(); } else { setErr(loginMessage(o)); setCode(''); }
  }
  return (
    <View style={s.root}>
      <Image source={require('../assets/logo.png')} style={s.logo} accessibilityLabel="Frost Nav logo" />
      <Text style={s.h1}>Frost Nav</Text>
      <Text style={s.body}>Sign in with your username, password and the 6-digit code from your authenticator app.</Text>
      <TextInput style={s.input} accessibilityLabel="Username" autoComplete="username" textContentType="username" placeholder="Username" placeholderTextColor={c.placeholder} autoCapitalize="none" autoCorrect={false} value={username} onChangeText={setUsername} />
      <TextInput style={s.input} accessibilityLabel="Password" autoComplete="current-password" textContentType="password" placeholder="Password" placeholderTextColor={c.placeholder} secureTextEntry autoCapitalize="none" value={password} onChangeText={setPassword} />
      <TextInput style={s.input} accessibilityLabel="6-digit code from your authenticator app" autoComplete="one-time-code" textContentType="oneTimeCode" placeholder="6-digit code" placeholderTextColor={c.placeholder} keyboardType="number-pad" maxLength={7} value={code} onChangeText={setCode} onSubmitEditing={() => ready && submit()} />
      {!!err && <Text style={s.err} accessibilityRole="alert" accessibilityLiveRegion="assertive">{err}</Text>}
      <Pressable disabled={!ready} onPress={submit} accessibilityRole="button" accessibilityLabel={busy ? 'Signing in' : 'Sign in'} accessibilityState={{ disabled: !ready, busy }} style={[s.button, !ready && { opacity: disabledOpacity }]}>
        {busy ? <ActivityIndicator color={c.navy} /> : <Text style={s.buttonText}>Sign in</Text>}
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: c.navy, padding: space.pad, justifyContent: 'center', gap: space.gap },
  logo: { width: 96, height: 96, alignSelf: 'flex-start' },
  h1: { color: c.ice, ...font.h1 } as any,
  body: { color: c.muted, ...font.body } as any,
  input: { backgroundColor: c.navyTop, borderColor: c.panel, borderWidth: 1, borderRadius: radius.input, color: c.ice, paddingHorizontal: 14, paddingVertical: 12, minHeight: TOUCH_MIN_DP, ...font.input },
  err: { color: c.error, ...font.label } as any,
  button: { backgroundColor: c.iceDeep, borderRadius: radius.button, paddingVertical: 14, minHeight: TOUCH_MIN_DP, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: c.navy, ...font.button } as any,
});
