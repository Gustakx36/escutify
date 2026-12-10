import {MicVocal} from 'lucide-react-native';
import React from 'react';
import {View} from 'react-native';

import type {TrackArtist} from '../api/types';
import {SheetItem} from './Sheet';

/** Faixa com mais de um artista ("feat"): escolher qual abrir. */
export function ArtistChoices({artists, onPick}: {artists: TrackArtist[]; onPick: (artist: TrackArtist) => void}) {
  return (
    <View>
      {artists.map((artist, i) => (
        <SheetItem key={`${artist.id ?? artist.name}-${i}`} icon={MicVocal} label={artist.name} onPress={() => onPick(artist)} />
      ))}
    </View>
  );
}
